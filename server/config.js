'use strict';
// Central configuration. Secrets come from the uncommitted .env file (see .env.example).
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const config = {
  port: Number(process.env.PORT) || 3000,
  dbFile: process.env.DB_FILE || path.join(__dirname, '..', 'data', 'twinops.db'),
  sessionSecret: process.env.SESSION_SECRET || '',
  simApiKey: process.env.SIM_API_KEY || '',
  isProduction: process.env.NODE_ENV === 'production',
  // Access log to the console (set LOG_REQUESTS=false to silence). Tests pass logRequests: false.
  logRequests: process.env.LOG_REQUESTS !== 'false',
  // Status rule: a reading inside the band but within this fraction of the band width
  // from either edge is "warning"; outside the band is "out_of_range".
  warningMarginFraction: 0.1
};

module.exports = config;
