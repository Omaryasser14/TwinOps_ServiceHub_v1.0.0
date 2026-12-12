'use strict';
// Read-only SQL helper for evidence and demos (no sqlite3 CLI needed).
// Usage: node scripts/db-query.js "SELECT id, status FROM tickets ORDER BY id DESC LIMIT 5"
const Database = require('better-sqlite3');
const config = require('../server/config');

const sql = process.argv[2];
if (!sql) { console.error('Usage: node scripts/db-query.js "<SELECT ...>"'); process.exit(1); }
const db = new Database(config.dbFile, { readonly: true, fileMustExist: true });
try {
  const rows = db.prepare(sql).all();
  console.table(rows);
} catch (err) {
  console.error('Query failed:', err.message);
  process.exitCode = 1;
} finally { db.close(); }
