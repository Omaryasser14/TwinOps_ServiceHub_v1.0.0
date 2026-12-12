'use strict';
// Data must survive a normal restart: create a ticket, close the database (server stop),
// open the same file again with a brand-new app (server start), and read the ticket back.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { openDatabase } = require('../server/db');
const { createApp } = require('../server/app');
const { seed } = require('../scripts/seed');
const { PASSWORD, SESSION_SECRET } = require('./helpers');

test('a created ticket is still returned after the server and database are restarted', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twinops-restart-'));
  const file = path.join(dir, 'restart.db');

  // --- first "server run" ---
  let db = openDatabase(file);
  seed(db, { demoPassword: PASSWORD, bcryptRounds: 4 });
  let agent = request.agent(createApp(db, { sessionSecret: SESSION_SECRET, logRequests: false }));
  await agent.post('/api/auth/login').send({ username: 'sara.op', password: PASSWORD });
  const created = await agent.post('/api/tickets').send({
    machineId: 2, faultType: 'other', priority: 'low', description: 'Persistence check across a restart.'
  });
  assert.equal(created.status, 201);
  const id = created.body.ticket.id;
  db.close();

  // --- second "server run" on the same file ---
  db = openDatabase(file);
  agent = request.agent(createApp(db, { sessionSecret: SESSION_SECRET, logRequests: false }));
  await agent.post('/api/auth/login').send({ username: 'nour.eng', password: PASSWORD });
  const fetched = await agent.get(`/api/tickets/${id}`);
  assert.equal(fetched.status, 200);
  assert.equal(fetched.body.ticket.description, 'Persistence check across a restart.');
  assert.equal(db.prepare('SELECT status FROM tickets WHERE id = ?').get(id).status, 'open');
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a login session survives a server restart (sessions are stored in SQLite)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twinops-session-'));
  const file = path.join(dir, 's.db');
  let db = openDatabase(file);
  seed(db, { demoPassword: PASSWORD, bcryptRounds: 4 });
  const login = await request(createApp(db, { sessionSecret: SESSION_SECRET, logRequests: false }))
    .post('/api/auth/login').send({ username: 'sara.op', password: PASSWORD });
  const cookie = login.headers['set-cookie'][0].split(';')[0];
  db.close();

  db = openDatabase(file);
  const me = await request(createApp(db, { sessionSecret: SESSION_SECRET, logRequests: false })).get('/api/auth/me').set('Cookie', cookie);
  assert.equal(me.body.user.username, 'sara.op');
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
