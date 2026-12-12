'use strict';
const express = require('express');
const bcrypt = require('bcrypt');
const { HttpError, badRequest } = require('../errors');
const { createLoginLimiter } = require('../middleware/security');

// Used when the username does not exist so the response time does not reveal valid usernames.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

module.exports = function authRoutes(db) {
  const router = express.Router();
  const limiter = createLoginLimiter();
  const findUser = db.prepare('SELECT id, username, display_name AS displayName, role, password_hash FROM users WHERE username = ?');

  router.post('/login', limiter.check, async (req, res, next) => {
    try {
      const { username, password } = req.body || {};
      if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
        throw badRequest('Username and password are required.', {
          ...(typeof username !== 'string' || !username.trim() ? { username: 'Enter your username.' } : {}),
          ...(typeof password !== 'string' || !password ? { password: 'Enter your password.' } : {})
        });
      }
      const user = findUser.get(username.trim().toLowerCase());
      const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
      if (!user || !ok) {
        limiter.fail(req);
        throw new HttpError(401, 'Invalid username or password.');
      }
      limiter.succeed(req);
      // New session id on login (prevents session fixation).
      req.session.regenerate((err) => {
        if (err) return next(err);
        req.session.userId = user.id;
        req.session.save((err2) => {
          if (err2) return next(err2);
          res.json({ user: { id: user.id, username: user.username, displayName: user.displayName, role: user.role } });
        });
      });
    } catch (err) { next(err); }
  });

  router.post('/logout', (req, res, next) => {
    req.session.destroy((err) => {
      if (err) return next(err);
      res.clearCookie('twinops.sid');
      res.status(204).end();
    });
  });

  // Returns the current user, or { user: null } when not logged in (avoids a console error on first load).
  router.get('/me', (req, res) => res.json({ user: req.user || null }));

  return router;
};
