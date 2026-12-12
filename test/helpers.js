'use strict';
// Shared test setup: a fresh temporary SQLite file + seeded data + an Express app per test file.
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { openDatabase } = require('../server/db');
const { createApp } = require('../server/app');
const { seed } = require('../scripts/seed');

const PASSWORD = 'test-password-123';
const SESSION_SECRET = 'test-session-secret-that-is-long-enough';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twinops-test-'));
  const file = path.join(dir, 'test.db');
  const db = openDatabase(file);
  seed(db, { demoPassword: PASSWORD, bcryptRounds: 4 });
  const app = createApp(db, { sessionSecret: SESSION_SECRET, logRequests: false });
  return {
    db, app, file, dir,
    /** Returns a supertest agent that keeps the session cookie after logging in as `username`. */
    async login(username) {
      const agent = request.agent(app);
      const res = await agent.post('/api/auth/login').send({ username, password: PASSWORD });
      if (res.status !== 200) throw new Error(`login failed for ${username}: ${res.status}`);
      return agent;
    },
    anon: () => request(app),
    close() { db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  };
}

const machineId = (db, name) => db.prepare('SELECT id FROM machines WHERE name = ?').get(name).id;
const countTickets = (db) => db.prepare('SELECT COUNT(*) AS n FROM tickets').get().n;

module.exports = { setup, PASSWORD, SESSION_SECRET, machineId, countTickets };
