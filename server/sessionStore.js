'use strict';
// Minimal express-session store backed by the same SQLite file,
// so logged-in sessions survive a normal server restart.
const session = require('express-session');

class SqliteSessionStore extends session.Store {
  constructor(db, { ttlMs = 8 * 60 * 60 * 1000 } = {}) {
    super();
    this.ttlMs = ttlMs;
    this.getStmt = db.prepare('SELECT sess FROM sessions WHERE sid = ? AND expires > ?');
    this.setStmt = db.prepare(
      'INSERT INTO sessions (sid, sess, expires) VALUES (?, ?, ?) ' +
      'ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expires = excluded.expires'
    );
    this.delStmt = db.prepare('DELETE FROM sessions WHERE sid = ?');
    this.pruneStmt = db.prepare('DELETE FROM sessions WHERE expires <= ?');
    this.touchStmt = db.prepare('UPDATE sessions SET expires = ? WHERE sid = ?');
  }
  expiryFor(sess) {
    const cookieExp = sess && sess.cookie && sess.cookie.expires;
    return cookieExp ? new Date(cookieExp).getTime() : Date.now() + this.ttlMs;
  }
  get(sid, cb) {
    try {
      const row = this.getStmt.get(sid, Date.now());
      cb(null, row ? JSON.parse(row.sess) : null);
    } catch (err) { cb(err); }
  }
  set(sid, sess, cb = () => {}) {
    try {
      this.setStmt.run(sid, JSON.stringify(sess), this.expiryFor(sess));
      if (Math.random() < 0.05) this.pruneStmt.run(Date.now());
      cb(null);
    } catch (err) { cb(err); }
  }
  touch(sid, sess, cb = () => {}) {
    try { this.touchStmt.run(this.expiryFor(sess), sid); cb(null); } catch (err) { cb(err); }
  }
  destroy(sid, cb = () => {}) {
    try { this.delStmt.run(sid); cb(null); } catch (err) { cb(err); }
  }
}

module.exports = SqliteSessionStore;
