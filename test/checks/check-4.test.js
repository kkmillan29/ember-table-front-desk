import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TODO, newApp, errCode, createRequest, notificationsFor } from './_app.js';

test("check 4: a manager cannot approve another location's request", TODO, async () => {
  const { app, call } = newApp();
  const req = await createRequest(call, 'staff-a', { location: 'A1', local_time: '2026-11-20 19:00' });
  const before = structuredClone(app.store.requests.get('A', req.id));
  const notesBefore = (await notificationsFor(call, 'manager-a1', req.id)).rows.length;

  const res = await call('manager-a3', 'POST', `/requests/${req.id}/approve`);
  assert.equal(res.status, 403);
  assert.equal(errCode(res.body), 'wrong_location');

  const after = app.store.requests.get('A', req.id);
  assert.equal(after.status, 'pending');
  assert.deepEqual(after, before);
  assert.equal((await notificationsFor(call, 'manager-a1', req.id)).rows.length, notesBefore);
});
