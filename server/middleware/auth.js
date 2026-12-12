'use strict';
const { HttpError } = require('../errors');

/** Loads the current user from the server-side session. The role is never taken from the request body. */
function loadUser(db) {
  const stmt = db.prepare('SELECT id, username, display_name AS displayName, role FROM users WHERE id = ?');
  return (req, _res, next) => {
    req.user = null;
    if (req.session && req.session.userId) {
      req.user = stmt.get(req.session.userId) || null;
    }
    next();
  };
}

function requireAuth(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'You must be logged in.'));
  next();
}

function requireRole(role) {
  return (req, _res, next) => {
    if (!req.user) return next(new HttpError(401, 'You must be logged in.'));
    if (req.user.role !== role) return next(new HttpError(403, `Only users with the ${role} role can do this.`));
    next();
  };
}

module.exports = { loadUser, requireAuth, requireRole };
