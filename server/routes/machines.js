'use strict';
const express = require('express');
const { hasValidSimKey } = require('./sim');
const { nowIso } = require('../db');
const { computeStatus, STATUSES } = require('../status');
const { badRequest, notFound, conflict, HttpError } = require('../errors');
const { requireAuth, requireRole } = require('../middleware/auth');
const { parseId, validateMachine, validateReading, hasErrors } = require('../validation');

const READINGS_ON_DETAIL = 20;

module.exports = function machineRoutes(db) {
  const router = express.Router();

  // Each machine with its latest reading and number of non-resolved tickets.
  const listStmt = db.prepare(`
    SELECT m.id, m.name, m.type, m.min_temp_c, m.max_temp_c, m.active, m.created_at, m.updated_at,
           r.temperature_c AS latest_temp_c, r.recorded_at AS latest_recorded_at,
           (SELECT COUNT(*) FROM tickets t WHERE t.machine_id = m.id AND t.status <> 'resolved') AS open_tickets
    FROM machines m
    LEFT JOIN readings r ON r.id = (
      SELECT r2.id FROM readings r2 WHERE r2.machine_id = m.id
      ORDER BY r2.recorded_at DESC, r2.id DESC LIMIT 1)
    ORDER BY m.name COLLATE NOCASE`);
  const oneStmt = db.prepare('SELECT * FROM machines WHERE id = ?');
  const readingsStmt = db.prepare(
    'SELECT id, temperature_c, recorded_at, source FROM readings WHERE machine_id = ? ORDER BY recorded_at DESC, id DESC LIMIT ?');
  const machineTicketsStmt = db.prepare(`
    SELECT t.id, t.fault_type, t.priority, t.status, t.created_at, t.resolved_at, u.display_name AS created_by_name
    FROM tickets t JOIN users u ON u.id = t.created_by
    WHERE t.machine_id = ? ORDER BY t.id DESC`);
  const nameTakenStmt = db.prepare('SELECT id FROM machines WHERE name = ? COLLATE NOCASE AND id <> ?');
  const insertStmt = db.prepare(`INSERT INTO machines (name, type, min_temp_c, max_temp_c, active, created_at, updated_at)
                                 VALUES (@name, @type, @minTempC, @maxTempC, @active, @now, @now)`);
  const updateStmt = db.prepare(`UPDATE machines SET name = @name, type = @type, min_temp_c = @minTempC,
                                 max_temp_c = @maxTempC, active = @active, updated_at = @now WHERE id = @id`);
  const openCountStmt = db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE machine_id = ? AND status <> 'resolved'");
  const deleteStmt = db.prepare('DELETE FROM machines WHERE id = ?');
  const insertReadingStmt = db.prepare(
    'INSERT INTO readings (machine_id, temperature_c, recorded_at, source) VALUES (?, ?, ?, ?)');

  const toDto = (row) => ({
    id: row.id,
    name: row.name,
    type: row.type,
    minTempC: row.min_temp_c,
    maxTempC: row.max_temp_c,
    active: row.active === 1,
    latestTempC: row.latest_temp_c ?? null,
    latestRecordedAt: row.latest_recorded_at ?? null,
    status: computeStatus(row.latest_temp_c ?? null, row.min_temp_c, row.max_temp_c),
    openTickets: row.open_tickets ?? 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  });

  function loadMachineDto(id) {
    const row = listStmt.all().find((r) => r.id === id);
    return row ? toDto(row) : null;
  }

  function idParam(req) {
    const id = parseId(req.params.id);
    if (id === null) throw badRequest('Machine id must be a positive integer.');
    return id;
  }

  // ---- J1: browse / search / filter ------------------------------------------------
  router.get('/', requireAuth, (req, res) => {
    const { q, status, active } = req.query;
    let statuses = null;
    if (status !== undefined && status !== '' && status !== 'all') {
      statuses = String(status).split(',').map((s) => s.trim()).filter(Boolean);
      const bad = statuses.filter((s) => !STATUSES.includes(s));
      if (bad.length) throw badRequest(`Unknown status filter: ${bad.join(', ')}. Allowed: ${STATUSES.join(', ')}.`);
    }
    if (active !== undefined && !['true', 'false', 'all', ''].includes(active)) {
      throw badRequest('active must be true, false or all.');
    }
    const term = typeof q === 'string' ? q.trim().toLowerCase() : '';
    let machines = listStmt.all().map(toDto);
    if (term) machines = machines.filter((m) => m.name.toLowerCase().includes(term));
    if (statuses) machines = machines.filter((m) => statuses.includes(m.status));
    if (active === 'true') machines = machines.filter((m) => m.active);
    if (active === 'false') machines = machines.filter((m) => !m.active);
    res.json({ machines, count: machines.length, generatedAt: nowIso() });
  });

  router.get('/:id', requireAuth, (req, res) => {
    const id = idParam(req);
    const machine = loadMachineDto(id);
    if (!machine) throw notFound('Machine');
    const readings = readingsStmt.all(id, READINGS_ON_DETAIL).map((r) => ({
      id: r.id, temperatureC: r.temperature_c, recordedAt: r.recorded_at, source: r.source,
      status: computeStatus(r.temperature_c, machine.minTempC, machine.maxTempC)
    }));
    const tickets = machineTicketsStmt.all(id).map((t) => ({
      id: t.id, faultType: t.fault_type, priority: t.priority, status: t.status,
      createdAt: t.created_at, resolvedAt: t.resolved_at, createdByName: t.created_by_name
    }));
    res.json({ machine, readings, tickets });
  });

  router.get('/:id/readings', requireAuth, (req, res) => {
    const id = idParam(req);
    const machine = oneStmt.get(id);
    if (!machine) throw notFound('Machine');
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 200);
    const readings = readingsStmt.all(id, limit).map((r) => ({
      id: r.id, temperatureC: r.temperature_c, recordedAt: r.recorded_at, source: r.source
    }));
    res.json({ machineId: id, readings });
  });

  // ---- Twin feed: readings posted by the simulator (API key, not a user session) ------
  router.post('/:id/readings', (req, res) => {
    const fromSimulator = hasValidSimKey(req);
    if (!fromSimulator) {
      // Allow engineers to post a manual reading from a logged-in session as well.
      if (!req.user) throw new HttpError(401, 'A valid X-Sim-Key header or an engineer session is required.');
      if (req.user.role !== 'engineer') throw new HttpError(403, 'Only engineers or the twin simulator can add readings.');
    }
    const id = idParam(req);
    const machine = oneStmt.get(id);
    if (!machine) throw notFound('Machine');
    const { errors, value } = validateReading(req.body);
    if (hasErrors(errors)) throw badRequest('Invalid reading.', errors);
    const recordedAt = value.recordedAt || nowIso();
    const source = fromSimulator ? 'simulator' : 'manual';
    const info = insertReadingStmt.run(id, value.temperatureC, recordedAt, source);
    res.status(201).json({
      reading: { id: Number(info.lastInsertRowid), machineId: id, temperatureC: value.temperatureC, recordedAt, source },
      machineStatus: computeStatus(value.temperatureC, machine.min_temp_c, machine.max_temp_c)
    });
  });

  // ---- Machine registry CRUD (engineers only) ----------------------------------------
  router.post('/', requireRole('engineer'), (req, res) => {
    const { errors, value } = validateMachine(req.body);
    if (!errors.name && nameTakenStmt.get(value.name, 0)) errors.name = 'A machine with this name already exists.';
    if (hasErrors(errors)) throw badRequest('Please correct the highlighted fields.', errors);
    const info = insertStmt.run({ ...value, active: value.active ? 1 : 0, now: nowIso() });
    res.status(201).location(`/api/machines/${info.lastInsertRowid}`)
      .json({ machine: loadMachineDto(Number(info.lastInsertRowid)) });
  });

  router.put('/:id', requireRole('engineer'), (req, res) => {
    const id = idParam(req);
    if (!oneStmt.get(id)) throw notFound('Machine');
    const { errors, value } = validateMachine(req.body);
    if (!errors.name && nameTakenStmt.get(value.name, id)) errors.name = 'A machine with this name already exists.';
    if (hasErrors(errors)) throw badRequest('Please correct the highlighted fields.', errors);
    updateStmt.run({ ...value, active: value.active ? 1 : 0, now: nowIso(), id });
    res.json({ machine: loadMachineDto(id) });
  });

  router.delete('/:id', requireRole('engineer'), (req, res) => {
    const id = idParam(req);
    if (!oneStmt.get(id)) throw notFound('Machine');
    const remove = db.transaction(() => {
      const { n } = openCountStmt.get(id);
      if (n > 0) throw conflict(`This machine has ${n} open ticket(s). Resolve them before deleting it, or mark it inactive.`);
      deleteStmt.run(id);
    });
    remove();
    res.status(204).end();
  });

  return router;
};
