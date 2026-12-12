'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, machineId } = require('./helpers');
const config = require('../server/config');

let ctx; let op; let eng;
test.before(async () => {
  ctx = setup();
  op = await ctx.login('sara.op');
  eng = await ctx.login('nour.eng');
});
test.after(() => ctx.close());

// ---- J1 ----
test('J1: GET /api/machines without a session → 401', async () => {
  assert.equal((await ctx.anon().get('/api/machines')).status, 401);
});

test('J1: list returns all machines with server-computed status and open-ticket counts', async () => {
  const res = await op.get('/api/machines');
  assert.equal(res.status, 200);
  assert.equal(res.body.count, 3);
  const byName = Object.fromEntries(res.body.machines.map((m) => [m.name, m]));
  assert.equal(byName['Heating Station HTR-01'].status, 'warning');
  assert.equal(byName['Heating Station HTR-01'].latestTempC, 172.4);
  assert.equal(byName['Forming Station FRM-01'].status, 'normal');
  assert.equal(byName['Output Conveyor CNV-01'].status, 'out_of_range');
  assert.equal(byName['Heating Station HTR-01'].openTickets, 1); // the resolved ticket is not counted
});

test('J1: filter ?status=warning returns only warning machines', async () => {
  const res = await op.get('/api/machines?status=warning');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.machines.map((m) => m.name), ['Heating Station HTR-01']);
});

test('J1: combined filter warning,out_of_range and search by name', async () => {
  const both = await op.get('/api/machines?status=warning,out_of_range');
  assert.equal(both.body.count, 2);
  const search = await op.get('/api/machines?q=conveyor');
  assert.deepEqual(search.body.machines.map((m) => m.name), ['Output Conveyor CNV-01']);
});

test('J1: no matches → 200 with an empty list (UI shows the empty state)', async () => {
  const res = await op.get('/api/machines?q=zzz-not-a-machine');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.machines, []);
});

test('J1: invalid status filter → 400', async () => {
  const res = await op.get('/api/machines?status=broken');
  assert.equal(res.status, 400);
});

test('J1: machine detail has at most the last 20 readings (newest first) and its ticket history', async () => {
  const id = machineId(ctx.db, 'Heating Station HTR-01');
  const res = await op.get(`/api/machines/${id}`);
  assert.equal(res.status, 200);
  assert.equal(res.body.readings.length, 20);
  assert.equal(res.body.readings[0].temperatureC, 172.4);
  assert.ok(res.body.readings[0].recordedAt >= res.body.readings[19].recordedAt);
  assert.equal(res.body.tickets.length, 2);
});

test('J1: unknown machine → 404, malformed id → 400', async () => {
  assert.equal((await op.get('/api/machines/999')).status, 404);
  assert.equal((await op.get('/api/machines/999')).body.error, 'Machine not found');
  assert.equal((await op.get('/api/machines/abc')).status, 400);
});

// ---- Readings from the twin simulator ----
test('readings: simulator key → 201 and the machine status is recomputed from the new reading', async () => {
  const saved = config.simApiKey;
  config.simApiKey = 'unit-test-sim-key';
  try {
    const id = machineId(ctx.db, 'Forming Station FRM-01');
    const res = await ctx.anon().post(`/api/machines/${id}/readings`).set('X-Sim-Key', 'unit-test-sim-key').send({ temperatureC: 70 });
    assert.equal(res.status, 201);
    assert.equal(res.body.machineStatus, 'out_of_range');
    const list = await op.get('/api/machines?q=forming');
    assert.equal(list.body.machines[0].status, 'out_of_range');
    assert.equal(list.body.machines[0].latestTempC, 70);
    // back to normal for later tests
    await ctx.anon().post(`/api/machines/${id}/readings`).set('X-Sim-Key', 'unit-test-sim-key').send({ temperatureC: 40 });
  } finally { config.simApiKey = saved; }
});

test('readings: no key and no session → 401; operator session → 403; bad value → 400', async () => {
  const id = machineId(ctx.db, 'Forming Station FRM-01');
  assert.equal((await ctx.anon().post(`/api/machines/${id}/readings`).send({ temperatureC: 40 })).status, 401);
  assert.equal((await op.post(`/api/machines/${id}/readings`).send({ temperatureC: 40 })).status, 403);
  assert.equal((await eng.post(`/api/machines/${id}/readings`).send({ temperatureC: 'hot' })).status, 400);
});

// ---- Machine registry CRUD ----
test('machines CRUD: operator cannot create (403); engineer creates (201), edits (200), deletes (204)', async () => {
  const body = { name: 'Trim Press TRM-01', type: 'other', minTempC: 20, maxTempC: 45, active: true };
  assert.equal((await op.post('/api/machines').send(body)).status, 403);

  const created = await eng.post('/api/machines').send(body);
  assert.equal(created.status, 201);
  assert.equal(created.body.machine.status, 'no_data');
  const id = created.body.machine.id;

  const updated = await eng.put(`/api/machines/${id}`).send({ ...body, maxTempC: 50, active: false });
  assert.equal(updated.status, 200);
  const row = ctx.db.prepare('SELECT max_temp_c, active FROM machines WHERE id = ?').get(id);
  assert.deepEqual(row, { max_temp_c: 50, active: 0 });

  assert.equal((await eng.delete(`/api/machines/${id}`).set('Content-Type', 'application/json')).status, 204);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM machines WHERE id = ?').get(id).n, 0);
});

test('machines: validation → 400 with field errors (min ≥ max, duplicate name, bad type)', async () => {
  const res = await eng.post('/api/machines').send({ name: 'Heating Station HTR-01', type: 'laser', minTempC: 90, maxTempC: 80 });
  assert.equal(res.status, 400);
  assert.ok(res.body.fields.name && res.body.fields.type && res.body.fields.maxTempC);
});

test('machines business rule: delete is blocked (409) while the machine has open tickets', async () => {
  const id = machineId(ctx.db, 'Output Conveyor CNV-01');
  const res = await eng.delete(`/api/machines/${id}`).set('Content-Type', 'application/json');
  assert.equal(res.status, 409);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM machines WHERE id = ?').get(id).n, 1);
});
