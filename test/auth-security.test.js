'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, PASSWORD } = require('./helpers');

let ctx;
test.before(() => { ctx = setup(); });
test.after(() => ctx.close());

test('login succeeds with correct credentials and sets an HttpOnly, SameSite session cookie', async () => {
  const res = await ctx.anon().post('/api/auth/login').send({ username: 'sara.op', password: PASSWORD });
  assert.equal(res.status, 200);
  assert.equal(res.body.user.role, 'operator');
  assert.equal(res.body.user.password_hash, undefined);
  const cookie = res.headers['set-cookie'].join(';');
  assert.match(cookie, /twinops\.sid=/);
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Lax/i);
});

test('login with a wrong password → 401 with a generic message', async () => {
  const res = await ctx.anon().post('/api/auth/login').send({ username: 'sara.op', password: 'nope' });
  assert.equal(res.status, 401);
  assert.equal(res.body.error, 'Invalid username or password.');
});

test('login with an unknown user → same 401 message (no username enumeration)', async () => {
  const res = await ctx.anon().post('/api/auth/login').send({ username: 'ghost', password: 'nope' });
  assert.equal(res.status, 401);
  assert.equal(res.body.error, 'Invalid username or password.');
});

test('login with missing fields → 400 with field messages', async () => {
  const res = await ctx.anon().post('/api/auth/login').send({});
  assert.equal(res.status, 400);
  assert.ok(res.body.fields.username && res.body.fields.password);
});

test('passwords are stored as bcrypt hashes, never in plain text', () => {
  const rows = ctx.db.prepare('SELECT password_hash FROM users').all();
  for (const r of rows) {
    assert.match(r.password_hash, /^\$2[aby]\$\d{2}\$/);
    assert.ok(!r.password_hash.includes(PASSWORD));
  }
});

test('GET /api/auth/me returns the session user, or null when anonymous', async () => {
  assert.deepEqual((await ctx.anon().get('/api/auth/me')).body, { user: null });
  const agent = await ctx.login('nour.eng');
  const res = await agent.get('/api/auth/me');
  assert.equal(res.body.user.username, 'nour.eng');
  assert.equal(res.body.user.role, 'engineer');
});

test('logout destroys the server-side session', async () => {
  const agent = await ctx.login('sara.op');
  assert.equal((await agent.get('/api/machines')).status, 200);
  assert.equal((await agent.post('/api/auth/logout').set('Content-Type', 'application/json')).status, 204);
  assert.equal((await agent.get('/api/machines')).status, 401);
});

test('a forged session cookie is rejected', async () => {
  const res = await ctx.anon().get('/api/machines').set('Cookie', 'twinops.sid=s%3Afake.signature');
  assert.equal(res.status, 401);
});

test('brute force: after 5 failed logins the 6th attempt → 429', async () => {
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await ctx.anon().post('/api/auth/login').send({ username: 'hassan.eng', password: 'wrong' })).status, 401);
  }
  const res = await ctx.anon().post('/api/auth/login').send({ username: 'hassan.eng', password: PASSWORD });
  assert.equal(res.status, 429);
});

test('CSRF control: a form-encoded (cross-site style) POST is refused with 415 and nothing is saved', async () => {
  const agent = await ctx.login('sara.op');
  const before = ctx.db.prepare('SELECT COUNT(*) AS n FROM tickets').get().n;
  const res = await agent.post('/api/tickets').type('form')
    .send('machineId=2&faultType=other&priority=low&description=forged%20request%20text');
  assert.equal(res.status, 415);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM tickets').get().n, before);
});

test('malformed JSON → 400 controlled error (no stack trace)', async () => {
  const agent = await ctx.login('sara.op');
  const res = await agent.post('/api/tickets').set('Content-Type', 'application/json').send('{"machineId": 1,');
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'Request body is not valid JSON.');
  assert.ok(!JSON.stringify(res.body).includes('at '));
});

test('security headers are present (CSP, nosniff, frame denial) and X-Powered-By is removed', async () => {
  const res = await ctx.anon().get('/');
  assert.match(res.headers['content-security-policy'], /default-src 'self'/);
  assert.match(res.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['x-frame-options'], 'DENY');
  assert.equal(res.headers['x-powered-by'], undefined);
});

test('unknown API route → 404 JSON', async () => {
  const res = await ctx.anon().get('/api/nope');
  assert.equal(res.status, 404);
  assert.match(res.body.error, /No API route/);
});
