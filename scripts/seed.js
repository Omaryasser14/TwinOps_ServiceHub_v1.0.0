'use strict';
// Resets the database and loads demo data: users, the 3 testbed machines, readings and tickets.
// Usage: npm run seed
const bcrypt = require('bcrypt');
const config = require('../server/config');
const { openDatabase } = require('../server/db');

function seed(db, { demoPassword, now = Date.now(), bcryptRounds = 10 } = {}) {
  if (!demoPassword) throw new Error('DEMO_PASSWORD is not set. Run "npm run setup" first.');
  const iso = (msAgo) => new Date(now - msAgo).toISOString();
  const MIN = 60 * 1000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;

  const run = db.transaction(() => {
    db.exec(`DELETE FROM sessions; DELETE FROM tickets; DELETE FROM readings; DELETE FROM machines; DELETE FROM users;
             DELETE FROM sqlite_sequence WHERE name IN ('tickets','readings','machines','users');`);

    const hash = bcrypt.hashSync(demoPassword, bcryptRounds);
    const insUser = db.prepare(
      'INSERT INTO users (username, display_name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?)');
    const users = {};
    for (const [username, name, role] of [
      ['sara.op', 'Sara (Operator)', 'operator'],
      ['youssef.op', 'Youssef (Operator)', 'operator'],
      ['nour.eng', 'Nour (Maintenance Engineer)', 'engineer'],
      ['hassan.eng', 'Hassan (Maintenance Engineer)', 'engineer']
    ]) {
      users[username] = Number(insUser.run(username, name, role, hash, iso(30 * DAY)).lastInsertRowid);
    }

    const insMachine = db.prepare(`INSERT INTO machines (name, type, min_temp_c, max_temp_c, active, created_at, updated_at)
                                   VALUES (?, ?, ?, ?, 1, ?, ?)`);
    const m = {};
    m.heater = Number(insMachine.run('Heating Station HTR-01', 'heating', 145, 175, iso(30 * DAY), iso(30 * DAY)).lastInsertRowid);
    m.former = Number(insMachine.run('Forming Station FRM-01', 'forming', 25, 60, iso(30 * DAY), iso(30 * DAY)).lastInsertRowid);
    m.conveyor = Number(insMachine.run('Output Conveyor CNV-01', 'cooling', 15, 40, iso(30 * DAY), iso(30 * DAY)).lastInsertRowid);

    // 30 readings per machine, one every 2 minutes, ending "now". Deterministic shapes:
    // heater drifts upward into the warning zone, former is stable, conveyor overheats.
    const insReading = db.prepare('INSERT INTO readings (machine_id, temperature_c, recorded_at, source) VALUES (?, ?, ?, ?)');
    const N = 30;
    for (let i = 0; i < N; i += 1) {
      const msAgo = (N - 1 - i) * 2 * MIN;
      const wobble = Math.sin(i * 1.7) * 0.6;
      const heater = 160 + (i / (N - 1)) * 12.4 + wobble * (i === N - 1 ? 0 : 1);
      const former = 41 + Math.sin(i * 0.9) * 2 + (i === N - 1 ? -Math.sin(i * 0.9) * 2 : 0);
      const conveyor = i < 20 ? 27 + wobble * 2 : 27 + (i - 19) * 1.66;
      insReading.run(m.heater, round1(heater), iso(msAgo), 'seed');
      insReading.run(m.former, round1(former), iso(msAgo), 'seed');
      insReading.run(m.conveyor, round1(i === N - 1 ? 43.6 : conveyor), iso(msAgo), 'seed');
    }

    const insTicket = db.prepare(`INSERT INTO tickets
      (machine_id, fault_type, priority, description, observed_temp_c, status, created_by, assigned_to,
       resolution_notes, created_at, updated_at, started_at, resolved_at)
      VALUES (@machine, @fault, @priority, @description, @observed, @status, @createdBy, @assignedTo,
       @notes, @createdAt, @updatedAt, @startedAt, @resolvedAt)`);
    const base = { observed: null, assignedTo: null, notes: null, startedAt: null, resolvedAt: null };
    insTicket.run({ ...base, machine: m.heater, fault: 'slow_warmup', priority: 'high',
      description: 'Heater took about 70 minutes to reach forming temperature at the start of the morning shift.',
      observed: 128, status: 'resolved', createdBy: users['sara.op'], assignedTo: users['nour.eng'],
      notes: 'Two failed ceramic heater elements in zone 3 replaced; warm-up back to about 50 minutes.',
      createdAt: iso(3 * DAY), startedAt: iso(3 * DAY - 2 * HOUR), resolvedAt: iso(2 * DAY), updatedAt: iso(2 * DAY) });
    insTicket.run({ ...base, machine: m.former, fault: 'mechanical', priority: 'medium',
      description: 'Forming plug stroke is uneven; some cups show thin walls near the rim on cavity 4.',
      status: 'in_progress', createdBy: users['youssef.op'], assignedTo: users['hassan.eng'],
      createdAt: iso(1 * DAY), startedAt: iso(20 * HOUR), updatedAt: iso(20 * HOUR) });
    insTicket.run({ ...base, machine: m.conveyor, fault: 'overheating', priority: 'high',
      description: 'Output conveyor area reading above 40 °C; stacked lids are sticking together.',
      observed: 43.1, status: 'open', createdBy: users['youssef.op'],
      createdAt: iso(25 * MIN), updatedAt: iso(25 * MIN) });
    insTicket.run({ ...base, machine: m.heater, fault: 'overheating', priority: 'medium',
      description: 'Sheet temperature creeping toward the upper limit; a few cups with holes on the last stack.',
      observed: 172, status: 'open', createdBy: users['sara.op'],
      createdAt: iso(10 * MIN), updatedAt: iso(10 * MIN) });
  });
  run();
  return db.prepare('SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM machines) AS machines, ' +
    '(SELECT COUNT(*) FROM readings) AS readings, (SELECT COUNT(*) FROM tickets) AS tickets').get();
}

function round1(x) { return Math.round(x * 10) / 10; }

module.exports = { seed };

if (require.main === module) {
  const db = openDatabase(config.dbFile);
  const counts = seed(db, { demoPassword: process.env.DEMO_PASSWORD });
  db.close();
  console.log('Seeded database:', config.dbFile, counts);
  console.log('Demo accounts: sara.op, youssef.op (operators); nour.eng, hassan.eng (engineers).');
  console.log('Password for all demo accounts: the DEMO_PASSWORD value in your .env file.');
}
