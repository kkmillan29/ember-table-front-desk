import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TODO, newApp, requestOf, createRequest, notificationsFor, listOf } from './_app.js';

test('check 7: repeated approval sends no second notification', TODO, async () => {
  const { app, call } = newApp();
  const req = await createRequest(call, 'staff-a', { location: 'A1', local_time: '2026-11-21 19:00' });

  const first = await call('manager-a1', 'POST', `/requests/${req.id}/approve`);
  assert.equal(first.status, 200);
  assert.equal(first.body.repeated, false);
  const afterFirst = await notificationsFor(call, 'manager-a1', req.id);
  const n = afterFirst.rows.length;
  assert.ok(n > 0);
  const stored = structuredClone(app.store.requests.get('A', req.id));
  const storeRows = listOf(app.store.notifications.list('A', {})).length;

  const second = await call('manager-a1', 'POST', `/requests/${req.id}/approve`);
  assert.equal(second.status, 200);
  assert.equal(second.body.repeated, true);
  assert.equal(requestOf(second.body).status, 'approved');

  const afterSecond = await notificationsFor(call, 'manager-a1', req.id);
  assert.equal(afterSecond.rows.length, n, 'notification count unchanged');
  assert.deepEqual(afterSecond.rows, afterFirst.rows, 'rows unchanged (no re-delivery)');
  assert.equal(listOf(app.store.notifications.list('A', {})).length, storeRows);
  assert.deepEqual(app.store.requests.get('A', req.id), stored, 'request unchanged');
});
