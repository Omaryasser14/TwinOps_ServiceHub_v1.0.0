'use strict';
const { HttpError } = require('../errors');

/** Basic hardening headers (no external dependency needed). */
function securityHeaders(_req, res, next) {
  res.set({
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
      "connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Cross-Origin-Opener-Policy': 'same-origin'
  });
  next();
}

/**
 * CSRF mitigation: state-changing API calls must be sent as application/json.
 * A cross-site HTML form cannot send that content type without a CORS preflight,
 * which this server never approves. Combined with SameSite=Lax session cookies.
 */
function requireJsonForWrites(req, _res, next) {
  const unsafe = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
  if (unsafe && !req.is('application/json')) {
    return next(new HttpError(415, 'Requests that change data must use Content-Type: application/json.'));
  }
  next();
}

/** Simple in-memory limiter for failed logins: 5 failures per username+IP per 15 minutes. */
function createLoginLimiter({ max = 5, windowMs = 15 * 60 * 1000 } = {}) {
  const failures = new Map();
  const key = (req) => `${req.ip}|${String((req.body && req.body.username) || '').toLowerCase()}`;
  return {
    check(req, _res, next) {
      const entry = failures.get(key(req));
      if (entry && entry.resetAt > Date.now() && entry.count >= max) {
        return next(new HttpError(429, 'Too many failed login attempts. Try again later.'));
      }
      next();
    },
    fail(req) {
      const k = key(req);
      const entry = failures.get(k);
      if (!entry || entry.resetAt <= Date.now()) failures.set(k, { count: 1, resetAt: Date.now() + windowMs });
      else entry.count += 1;
    },
    succeed(req) { failures.delete(key(req)); }
  };
}

module.exports = { securityHeaders, requireJsonForWrites, createLoginLimiter };
