'use strict';
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const SCHEMA_FILE = path.join(__dirname, '..', 'db', 'schema.sql');

/** Opens (or creates) the SQLite database file and applies the idempotent schema. */
function openDatabase(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(fs.readFileSync(SCHEMA_FILE, 'utf8'));
  return db;
}

const nowIso = () => new Date().toISOString();

module.exports = { openDatabase, nowIso };
