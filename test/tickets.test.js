'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, machineId, countTickets } = require('./helpers');

let ctx; let op; let op2; let eng;
const json = { 'Content-Type': 'application/json' };
test.before(async () => {
  ctx = setup();
  op = await ctx.login('sara.op');
  op2 = await ctx.login('youssef.op');
  eng = await ctx.login('nour.eng');
});
test.after(() => ctx.close());

const valid = (overrides = {}) => ({
  machineId: machineId(ctx.db, 'Forming Station FRM-01'),
  faultType: 'under_temperature',
  priority: 'medium',
  observedTempC: 22.5,
  description: 'Mould temperature dropped below 25 °C during the second shift.',
  ...overrides
});

// ---------------- J2: create ----------------
test('J2: valid request → 201, Location header, and the stored row matches', async () => {
  const before = countTickets(ctx.db);
  const res = await op.post('/api/tickets').send(valid({ description: '  Mould temperature dropped below 25 °C.  ' }));
  assert.equal(res.status, 201);
  assert.match(res.headers.location, /^\/api\/tickets\/\d+$/);
  const t = res.body.ticket;
  assert.equal(t.status, 'open');
  assert.equal(t.createdByName, 'Sara (Operator)');
  assert.equal(countTickets(ctx.db), before + 1);
  const row = ctx.db.prepare('SELECT * FROM tickets WHERE id = ?').get(t.id);
  assert.equal(row.description, 'Mould temperature dropped below 25 °C.'); // trimmed on the server
  assert.equal(row.observed_temp_c, 22.5);
  assert.equal(row.status, 'open');
  assert.equal(row.fault_type, 'under_temperature');
  // newest first in the list
  const list = await op.get('/api/tickets');
  assert.equal(list.body.tickets[0].id, t.id);
});

test('J2: not logged in → 401 and no row added', async () => {
  const before = countTickets(ctx.db);
  assert.equal((await ctx.anon().post('/api/tickets').send(valid({ faultType: 'other' }))).status, 401);
  assert.equal(countTickets(ctx.db), before);
});

const invalidCases = [
  ['short description (after trimming)', { description: '   too short   ' }, 'description'],
  ['unknown machine', { machineId: 999 }, 'machineId'],
  ['temperature above 400 °C', { observedTempC: 450 }, 'observedTempC'],
  ['negative temperature', { observedTempC: -3 }, 'observedTempC'],
  ['fault type not in the list', { faultType: 'explosion' }, 'faultType'],
  ['priority not in the list', { priority: 'urgent' }, 'priority'],
  ['description over 500 characters', { description: 'x'.repeat(501) }, 'description']
];
for (const [name, override, fieldName] of invalidCases) {
  test(`J2 negative: ${name} → 400 with a field message and no row added`, async () => {
    const before = countTickets(ctx.db);
    const res = await op.post('/api/tickets').send(valid({ faultType: 'other', ...override }));
    assert.equal(res.status, 400);
    assert.ok(res.body.fields[fieldName], `expected a message for ${fieldName}`);
    assert.equal(countTickets(ctx.db), before);
  });
}

test('J2 negative: inactive machine → 400', async () => {
  const id = machineId(ctx.db, 'Forming Station FRM-01');
  ctx.db.prepare('UPDATE machines SET active = 0 WHERE id = ?').run(id);
  try {
    const before = countTickets(ctx.db);
    const res = await op.post('/api/tickets').send(valid({ faultType: 'other' }));
    assert.equal(res.status, 400);
    assert.match(res.body.fields.machineId, /inactive/);
    assert.equal(countTickets(ctx.db), before);
  } finally { ctx.db.prepare('UPDATE machines SET active = 1 WHERE id = ?').run(id); }
});

test('J2 business rule: duplicate open ticket for the same machine + fault type → 409 and no row added', async () => {
  // Seed already has an open "overheating" ticket on the conveyor.
  const before = countTickets(ctx.db);
  const res = await op2.post('/api/tickets').send(valid({ machineId: machineId(ctx.db, 'Output Conveyor CNV-01'), faultType: 'overheating' }));
  assert.equal(res.status, 409);
  assert.ok(res.body.existingTicketId);
  assert.equal(countTickets(ctx.db), before);
});

test('J2 business rule: the same fault type is allowed again once the earlier ticket is resolved', async () => {
  // Seed has a RESOLVED slow_warmup ticket on the heater.
  const res = await op.post('/api/tickets').send(valid({ machineId: machineId(ctx.db, 'Heating Station HTR-01'), faultType: 'slow_warmup' }));
  assert.equal(res.status, 201);
});

test('J2: the database itself refuses a duplicate open ticket (partial unique index backstop)', () => {
  const t = ctx.db.prepare("SELECT machine_id, fault_type, created_by FROM tickets WHERE status = 'open' LIMIT 1").get();
  assert.throws(() => ctx.db.prepare(`INSERT INTO tickets (machine_id, fault_type, priority, description, status, created_by, created_at, updated_at)
    VALUES (?, ?, 'low', 'direct insert test', 'open', ?, 'x', 'x')`).run(t.machine_id, t.fault_type, t.created_by), /UNIQUE/);
});

test('J1: tickets can be filtered by status, priority and machine', async () => {
  const open = await op.get('/api/tickets?status=open');
  assert.ok(open.body.tickets.length > 0 && open.body.tickets.every((t) => t.status === 'open'));
  const high = await op.get('/api/tickets?priority=high');
  assert.ok(high.body.tickets.every((t) => t.priority === 'high'));
  const mid = machineId(ctx.db, 'Output Conveyor CNV-01');
  const byMachine = await op.get(`/api/tickets?machineId=${mid}`);
  assert.ok(byMachine.body.tickets.every((t) => t.machineId === mid));
  assert.equal((await op.get('/api/tickets?status=done')).status, 400);
});

// ---------------- J3: review / update ----------------
async function newOpenTicket(faultType = 'mechanical') {
  const res = await op.post('/api/tickets').send(valid({ machineId: machineId(ctx.db, 'Output Conveyor CNV-01'), faultType, description: `Test ticket for ${faultType} workflow.` }));
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.ticket.id;
}

test('J3 access: operator PATCH → 403, no session → 401, and the row is unchanged', async () => {
  const id = await newOpenTicket('mechanical');
  assert.equal((await op.patch(`/api/tickets/${id}`).send({ status: 'in_progress' })).status, 403);
  assert.equal((await ctx.anon().patch(`/api/tickets/${id}`).send({ status: 'in_progress' })).status, 401);
  assert.equal(ctx.db.prepare('SELECT status FROM tickets WHERE id = ?').get(id).status, 'open');
});

test('J3 full workflow: Open → In progress → Resolved updates the stored row and the overview count', async () => {
  const conveyor = machineId(ctx.db, 'Output Conveyor CNV-01');
  const id = await newOpenTicket('other');
  const countBefore = (await op.get(`/api/machines/${conveyor}`)).body.machine.openTickets;

  const skip = await eng.patch(`/api/tickets/${id}`).send({ status: 'resolved', resolutionNotes: 'Trying to skip a step.' });
  assert.equal(skip.status, 409, 'Open → Resolved must not be allowed directly');

  const started = await eng.patch(`/api/tickets/${id}`).send({ status: 'in_progress' });
  assert.equal(started.status, 200);
  assert.equal(started.body.ticket.status, 'in_progress');
  assert.equal(started.body.ticket.assignedToName, 'Nour (Maintenance Engineer)');
  assert.ok(started.body.ticket.startedAt);

  const noNotes = await eng.patch(`/api/tickets/${id}`).send({ status: 'resolved' });
  assert.equal(noNotes.status, 400);
  assert.ok(noNotes.body.fields.resolutionNotes);
  const shortNotes = await eng.patch(`/api/tickets/${id}`).send({ status: 'resolved', resolutionNotes: 'done' });
  assert.equal(shortNotes.status, 400);

  const resolved = await eng.patch(`/api/tickets/${id}`).send({ status: 'resolved', resolutionNotes: 'Replaced the worn conveyor bearing and re-tensioned the belt.' });
  assert.equal(resolved.status, 200);
  const row = ctx.db.prepare('SELECT status, assigned_to, resolution_notes, resolved_at FROM tickets WHERE id = ?').get(id);
  const nour = ctx.db.prepare("SELECT id FROM users WHERE username = 'nour.eng'").get().id;
  assert.equal(row.status, 'resolved');
  assert.equal(row.assigned_to, nour);
  assert.equal(row.resolution_notes, 'Replaced the worn conveyor bearing and re-tensioned the belt.');
  assert.ok(row.resolved_at);

  const countAfter = (await op.get(`/api/machines/${conveyor}`)).body.machine.openTickets;
  assert.equal(countAfter, countBefore - 1);
  const openList = await op.get('/api/tickets?status=open');
  assert.ok(!openList.body.tickets.some((t) => t.id === id));
});

test('J3 business rules: a resolved ticket cannot go back to Open (409) and is locked against edits', async () => {
  const resolvedId = ctx.db.prepare("SELECT id FROM tickets WHERE status = 'resolved' LIMIT 1").get().id;
  const before = ctx.db.prepare('SELECT * FROM tickets WHERE id = ?').get(resolvedId);
  assert.equal((await eng.patch(`/api/tickets/${resolvedId}`).send({ status: 'open' })).status, 409);
  assert.equal((await eng.patch(`/api/tickets/${resolvedId}`).send({ resolutionNotes: 'Changing history afterwards.' })).status, 409);
  assert.deepEqual(ctx.db.prepare('SELECT * FROM tickets WHERE id = ?').get(resolvedId), before);
});

test('J3: In progress → Open (backwards) → 409', async () => {
  const id = await newOpenTicket('slow_warmup');
  await eng.patch(`/api/tickets/${id}`).send({ status: 'in_progress' });
  assert.equal((await eng.patch(`/api/tickets/${id}`).send({ status: 'open' })).status, 409);
});

test('J3: unknown fields and invalid status values → 400; unknown ticket → 404', async () => {
  const id = ctx.db.prepare("SELECT id FROM tickets WHERE status = 'open' LIMIT 1").get().id;
  assert.equal((await eng.patch(`/api/tickets/${id}`).send({ status: 'closed' })).status, 400);
  assert.equal((await eng.patch(`/api/tickets/${id}`).send({ createdBy: 1 })).status, 400);
  assert.equal((await eng.patch('/api/tickets/99999').send({ status: 'in_progress' })).status, 404);
});

test('J3: the role comes from the server session — a role field in the body is ignored', async () => {
  const id = ctx.db.prepare("SELECT id FROM tickets WHERE status = 'open' LIMIT 1").get().id;
  const res = await op.patch(`/api/tickets/${id}`).send({ status: 'in_progress', role: 'engineer' });
  assert.equal(res.status, 403);
});

// ---------------- Cancel (delete) ----------------
test('cancel: creator can delete their own Open ticket (204); others get 403; non-open → 409', async () => {
  const id = await newOpenTicket('under_temperature');
  assert.equal((await op2.delete(`/api/tickets/${id}`).set(json)).status, 403);
  assert.equal((await op.delete(`/api/tickets/${id}`).set(json)).status, 204);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM tickets WHERE id = ?').get(id).n, 0);
  assert.equal((await op.get(`/api/tickets/${id}`)).status, 404);

  const inProgress = ctx.db.prepare("SELECT id, created_by FROM tickets WHERE status = 'in_progress' LIMIT 1").get();
  const creator = ctx.db.prepare('SELECT username FROM users WHERE id = ?').get(inProgress.created_by).username;
  const agent = await ctx.login(creator);
  assert.equal((await agent.delete(`/api/tickets/${inProgress.id}`).set(json)).status, 409);
});

// ---------------- Injection / XSS data handling ----------------
test('security: SQL metacharacters in search are treated as data (parameterised queries)', async () => {
  const before = countTickets(ctx.db);
  const res = await op.get(`/api/tickets?q=${encodeURIComponent("'; DROP TABLE tickets; --")}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.tickets, []);
  assert.equal(countTickets(ctx.db), before);
});

test('security: HTML in a description is stored and returned as plain text (the UI renders it with textContent)', async () => {
  const payload = '<img src=x onerror=alert(1)> heater zone 1 tripped';
  const res = await op.post('/api/tickets').send(valid({ machineId: machineId(ctx.db, 'Heating Station HTR-01'), faultType: 'mechanical', description: payload }));
  assert.equal(res.status, 201);
  assert.equal(res.body.ticket.description, payload);
  assert.match(res.headers['content-type'], /application\/json/);
});
