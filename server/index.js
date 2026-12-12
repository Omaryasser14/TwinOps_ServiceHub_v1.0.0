'use strict';
const config = require('./config');
const { openDatabase } = require('./db');
const { createApp } = require('./app');

const db = openDatabase(config.dbFile);
const app = createApp(db);

const server = app.listen(config.port, () => {
  console.log(`TwinOps ServiceHub running at http://localhost:${config.port}`);
  console.log(`Database: ${config.dbFile}`);
});

function shutdown(signal) {
  console.log(`${signal} received, closing server and database...`);
  server.close(() => { db.close(); process.exit(0); });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
