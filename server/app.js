'use strict';
const path = require('path');
const express = require('express');
const session = require('express-session');
const config = require('./config');
const SqliteSessionStore = require('./sessionStore');
const { HttpError } = require('./errors');
const { loadUser } = require('./middleware/auth');
const { securityHeaders, requireJsonForWrites } = require('./middleware/security');

/**
 * Builds the Express application around an open better-sqlite3 database.
 * Kept separate from server start-up so tests can create an app on a temporary database.
 */
/** One line per API request: time, method, path, status, duration, user. Added for diagnosis D2. */
function requestLogger(req, res, next) {
  if (!req.path.startsWith('/api/')) return next();
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    const who = req.user ? `${req.user.username}(${req.user.role})` : (req.get('X-Sim-Key') ? 'simulator-key' : 'anonymous');
    console.log(`${new Date().toISOString()} ${req.method} ${req.originalUrl} ${res.statusCode} ${ms.toFixed(1)}ms ${who}`);
  });
  next();
}

function createApp(db, options = {}) {
  const sessionSecret = options.sessionSecret || config.sessionSecret;
  if (!sessionSecret || sessionSecret.length < 16) {
    throw new Error('SESSION_SECRET is missing or too short. Run "npm run setup" to create .env.');
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);
  app.use(securityHeaders);
  if (options.logRequests ?? config.logRequests) app.use(requestLogger);

  app.use('/api', express.json({ limit: '20kb' }));
  app.use(session({
    name: 'twinops.sid',
    secret: sessionSecret,
    store: new SqliteSessionStore(db),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: { httpOnly: true, sameSite: 'lax', secure: config.isProduction, maxAge: 8 * 60 * 60 * 1000 }
  }));
  app.use(loadUser(db));

  app.get('/api/health', (_req, res) => res.json({ ok: true, time: new Date().toISOString() }));
  app.use('/api', requireJsonForWrites);
  app.use('/api/auth', require('./routes/auth')(db));
  app.use('/api/machines', require('./routes/machines')(db));
  app.use('/api/tickets', require('./routes/tickets')(db));
  app.use('/api/sim', require('./routes/sim').simRoutes(db));
  app.use('/api', (req, _res, next) => next(new HttpError(404, `No API route for ${req.method} ${req.path}`)));

  // Front end (static files + single-page fallback).
  const publicDir = path.join(__dirname, '..', 'public');
  app.use(express.static(publicDir, { index: 'index.html', extensions: ['html'] }));
  app.get('*', (_req, res) => res.sendFile(path.join(publicDir, 'index.html')));

  // Controlled error responses: always JSON { error, fields? } with a correct status code.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    let status = err.status || err.statusCode || 500;
    let message = err.message;
    if (err.type === 'entity.parse.failed') { status = 400; message = 'Request body is not valid JSON.'; }
    if (err.type === 'entity.too.large') { status = 413; message = 'Request body is too large.'; }
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') { status = 409; message = 'This record conflicts with an existing one.'; }
    if (status >= 500) {
      console.error(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`, err);
      message = 'Internal server error.';
    }
    const body = { error: message };
    if (err.fields) body.fields = err.fields;
    if (err.existingTicketId) body.existingTicketId = err.existingTicketId;
    res.status(status).json(body);
  });

  return app;
}

module.exports = { createApp };
