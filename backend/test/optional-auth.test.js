'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { optionalAuth } = require('../src/middleware/auth');

const config = { jwtSecret: 'x'.repeat(40) };

test('no token: the request continues as a guest keyed by network address', async () => {
  let err = 'not called';
  const req = { headers: {}, ip: '9.9.9.9' };
  optionalAuth(config)(req, {}, (e) => { err = e; });
  assert.equal(err, undefined);
  assert.deepEqual(req.user, { _id: 'guest:9.9.9.9', guest: true });
});

test('a token that is not valid is still refused (an expired login must log in again)', async () => {
  const req = { headers: { authorization: 'Bearer not-a-real-token' }, ip: '9.9.9.9' };
  const err = await new Promise((resolve) => optionalAuth(config)(req, {}, resolve));
  assert.equal(err.status, 401);
  assert.equal(req.user, undefined);
});
