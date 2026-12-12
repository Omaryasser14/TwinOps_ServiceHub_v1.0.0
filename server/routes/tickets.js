'use strict';
const express = require('express');
const { nowIso } = require('../db');
const { badRequest, notFound, conflict, HttpError } = require('../errors');
const { requireAuth, requireRole } = require('../middleware/auth');
const {
  FAULT_TYPES, PRIORITIES, TICKET_STATUSES,
  parseId, validateNewTicket, validateTicketUpdate, hasErrors
} = require('../validation');

// Allowed forward transitions (one step at a time). Resolved is final.
const NEXT_STATUS = { open: 'in_progress', in_progress: 'resolved', resolved: null };
const MIN_RESOLUTION_NOTES = 10;

module.exports = function ticketRoutes(db) {
  const router = express.Router();

  const selectBase = `
    SELECT t.*, m.name AS machine_name,
           cu.display_name AS created_by_name, au.display_name AS assigned_to_name
    FROM tickets t
    JOIN machines m ON m.id = t.machine_id
    JOIN users cu ON cu.id = t.created_by
    LEFT JOIN users au ON au.id = t.assigned_to`;
  const oneStmt = db.prepare(`${selectBase} WHERE t.id = ?`);
  const machineStmt = db.prepare('SELECT id, active FROM machines WHERE id = ?');
  const duplicateStmt = db.prepare(
    "SELECT id FROM tickets WHERE machine_id = ? AND fault_type = ? AND status <> 'resolved' LIMIT 1");
  const insertStmt = db.prepare(`
    INSERT INTO tickets (machine_id, fault_type, priority, description, observed_temp_c, status, created_by, created_at, updated_at)
    VALUES (@machineId, @faultType, @priority, @description, @observedTempC, 'open', @createdBy, @now, @now)`);
  const deleteStmt = db.prepare('DELETE FROM tickets WHERE id = ?');

  const toDto = (t) => ({
    id: t.id,
    machineId: t.machine_id,
    machineName: t.machine_name,
    faultType: t.fault_type,
    priority: t.priority,
    description: t.description,
    observedTempC: t.observed_temp_c,
    status: t.status,
    createdBy: t.created_by,
    createdByName: t.created_by_name,
    assignedTo: t.assigned_to,
    assignedToName: t.assigned_to_name,
    resolutionNotes: t.resolution_notes,
    createdAt: t.created_at,
    updatedAt: t.updated_at,
    startedAt: t.started_at,
    resolvedAt: t.resolved_at
  });

  function idParam(req) {
    const id = parseId(req.params.id);
    if (id === null) throw badRequest('Ticket id must be a positive integer.');
    return id;
  }

  // ---- J1 (tickets page): list with filters ------------------------------------------
  router.get('/', requireAuth, (req, res) => {
    const where = [];
    const params = [];
    const { status, priority, machineId, mine, q } = req.query;
    if (status && status !== 'all') {
      const list = String(status).split(',');
      if (list.some((s) => !TICKET_STATUSES.includes(s))) throw badRequest(`status must be one of: ${TICKET_STATUSES.join(', ')}.`);
      where.push(`t.status IN (${list.map(() => '?').join(',')})`);
      params.push(...list);
    }
    if (priority && priority !== 'all') {
      if (!PRIORITIES.includes(priority)) throw badRequest(`priority must be one of: ${PRIORITIES.join(', ')}.`);
      where.push('t.priority = ?');
      params.push(priority);
    }
    if (machineId && machineId !== 'all') {
      const id = parseId(machineId);
      if (id === null) throw badRequest('machineId must be a positive integer.');
      where.push('t.machine_id = ?');
      params.push(id);
    }
    if (mine === 'true') {
      where.push('(t.created_by = ? OR t.assigned_to = ?)');
      params.push(req.user.id, req.user.id);
    }
    if (typeof q === 'string' && q.trim()) {
      where.push("(t.description LIKE ? ESCAPE '\\' OR m.name LIKE ? ESCAPE '\\')");
      const like = `%${q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      params.push(like, like);
    }
    const sql = `${selectBase} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY t.id DESC`;
    const tickets = db.prepare(sql).all(...params).map(toDto);
    res.json({ tickets, count: tickets.length });
  });

  router.get('/:id', requireAuth, (req, res) => {
    const row = oneStmt.get(idParam(req));
    if (!row) throw notFound('Ticket');
    res.json({ ticket: toDto(row) });
  });

  // ---- J2: create a maintenance request ----------------------------------------------
  router.post('/', requireAuth, (req, res) => {
    const { errors, value } = validateNewTicket(req.body);
    if (!errors.machineId && value.machineId !== null) {
      const machine = machineStmt.get(value.machineId);
      if (!machine) errors.machineId = 'The selected machine does not exist.';
      else if (machine.active !== 1) errors.machineId = 'The selected machine is inactive.';
    }
    if (hasErrors(errors)) throw badRequest('Please correct the highlighted fields.', errors);

    const create = db.transaction(() => {
      // Business rule: one non-resolved ticket per machine + fault type.
      const dup = duplicateStmt.get(value.machineId, value.faultType);
      if (dup) {
        const err = conflict(`Ticket #${dup.id} for this machine and fault type is still open. Add to that ticket instead.`);
        err.existingTicketId = dup.id;
        throw err;
      }
      const info = insertStmt.run({ ...value, createdBy: req.user.id, now: nowIso() });
      return Number(info.lastInsertRowid);
    });
    const id = create();
    res.status(201).location(`/api/tickets/${id}`).json({ ticket: toDto(oneStmt.get(id)) });
  });

  // ---- J3: engineers progress / resolve a ticket -------------------------------------
  router.patch('/:id', requireRole('engineer'), (req, res) => {
    const id = idParam(req);
    const { errors, value } = validateTicketUpdate(req.body);
    if (hasErrors(errors)) throw badRequest('Invalid update.', errors);

    const update = db.transaction(() => {
      const current = oneStmt.get(id);
      if (!current) throw notFound('Ticket');
      if (current.status === 'resolved') throw conflict('This ticket is resolved and locked against further changes.');

      const now = nowIso();
      const next = { ...current };
      if (value.assignToMe) next.assigned_to = req.user.id;
      if (value.resolutionNotes !== undefined) next.resolution_notes = value.resolutionNotes;

      if (value.status !== undefined && value.status !== current.status) {
        if (NEXT_STATUS[current.status] !== value.status) {
          throw conflict(`Status can only move forward one step: ${current.status} → ${NEXT_STATUS[current.status]}.`);
        }
        if (value.status === 'in_progress') {
          next.started_at = now;
          if (!next.assigned_to) next.assigned_to = req.user.id;
        }
        if (value.status === 'resolved') {
          if (!next.resolution_notes || next.resolution_notes.length < MIN_RESOLUTION_NOTES) {
            throw badRequest('Resolution notes are required to resolve a ticket.', {
              resolutionNotes: `Describe the fix in at least ${MIN_RESOLUTION_NOTES} characters.`
            });
          }
          if (!next.assigned_to) next.assigned_to = req.user.id;
          next.resolved_at = now;
        }
        next.status = value.status;
      }

      db.prepare(`UPDATE tickets SET status = ?, assigned_to = ?, resolution_notes = ?, started_at = ?,
                  resolved_at = ?, updated_at = ? WHERE id = ?`)
        .run(next.status, next.assigned_to, next.resolution_notes, next.started_at, next.resolved_at, now, id);
    });
    update();
    res.json({ ticket: toDto(oneStmt.get(id)) });
  });

  // ---- Cancel (delete) own ticket while it is still Open -----------------------------
  router.delete('/:id', requireAuth, (req, res) => {
    const id = idParam(req);
    const remove = db.transaction(() => {
      const t = oneStmt.get(id);
      if (!t) throw notFound('Ticket');
      if (t.created_by !== req.user.id) throw new HttpError(403, 'You can only cancel tickets you created.');
      if (t.status !== 'open') throw conflict('Only Open tickets can be cancelled. This one is already being handled.');
      deleteStmt.run(id);
    });
    remove();
    res.status(204).end();
  });

  router.get('/meta/options', requireAuth, (_req, res) => {
    res.json({ faultTypes: FAULT_TYPES, priorities: PRIORITIES, statuses: TICKET_STATUSES });
  });

  return router;
};
