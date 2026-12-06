import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TODO, newApp, errCode, createRequest } from './_app.js';

test('check 5: missing role denied', TODO, async () => {
  const { app, call } = newApp();
  const req = await createRequest(call, 'staff-a', { location: 'A1', local_time: '2026-11-20 19:00' });
  const before = structuredClone(app.store.requests.get('A', req.id));

  const list = await call('norole-a', 'GET', '/requests');
  assert.equal(list.status, 403);
  assert.equal(errCode(list.body), 'missing_role');

  const approve = await call('norole-a', 'POST', `/requests/${req.id}/approve`);
  assert.equal(approve.status, 403);
  assert.equal(errCode(approve.body), 'missing_role');
  assert.deepEqual(app.store.requests.get('A', req.id), before);

  const anonymous = await call(null, 'GET', '/requests');
  assert.equal(anonymous.status, 401);
  assert.equal(errCode(anonymous.body), 'unauthenticated');

  const unknown = await call('nobody-x', 'GET', '/requests');
  assert.equal(unknown.status, 401);
  assert.equal(errCode(unknown.body), 'unauthenticated');
});
