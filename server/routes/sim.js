'use strict';
const express = require('express');
const crypto = require('crypto');
const config = require('../config');
const { HttpError } = require('../errors');

/** Constant-time comparison of the X-Sim-Key header with SIM_API_KEY. */
function hasValidSimKey(req) {
  const key = req.get('X-Sim-Key');
  if (!config.simApiKey || typeof key !== 'string') return false;
  const a = Buffer.from(key);
  const b = Buffer.from(config.simApiKey);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Read-only machine list for the twin simulator (authenticated by API key, not by a user session). */
function simRoutes(db) {
  const router = express.Router();
  const stmt = db.prepare(`
    SELECT m.id, m.name, m.type, m.min_temp_c AS minTempC, m.max_temp_c AS maxTempC, m.active,
      (SELECT temperature_c FROM readings r WHERE r.machine_id = m.id ORDER BY recorded_at DESC, id DESC LIMIT 1) AS latestTempC
    FROM machines m ORDER BY m.id`);
  router.get('/machines', (req, res) => {
    if (!hasValidSimKey(req)) throw new HttpError(401, 'A valid X-Sim-Key header is required.');
    res.json({ machines: stmt.all().map((m) => ({ ...m, active: m.active === 1 })) });
  });
  return router;
}

module.exports = { simRoutes, hasValidSimKey };
