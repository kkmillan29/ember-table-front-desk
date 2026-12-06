import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newApp, requestBody, decisionOf, createRequest, notificationsFor, storeList } from './_app.js';

test('check 7: repeated approval sends no second notification', async () => {
  const { app, call } = newApp();
  const req = await createRequest(call, 'staff-a', { location: 'A1', local_time: '2026-11-21 19:00' });

  const first = await call('manager-a1', 'POST', `/requests/${req.id}/approve`);
  assert.equal(first.status, 200);
  assert.equal(decisionOf(first.body).repeated, false);
  const afterFirst = await notificationsFor(call, 'manager-a1', req.id);
  const n = afterFirst.rows.length;
  assert.ok(n > 0);
  const stored = structuredClone(app.store.requests.get('A', req.id));
  const storeRows = storeList(app.store.notifications.list('A', {})).length;

  const second = await call('manager-a1', 'POST', `/requests/${req.id}/approve`);
  assert.equal(second.status, 200);
  assert.equal(decisionOf(second.body).repeated, true);
  assert.equal(decisionOf(second.body).request.status, 'approved');

  const afterSecond = await notificationsFor(call, 'manager-a1', req.id);
  assert.equal(afterSecond.rows.length, n, 'notification count unchanged');
  assert.deepEqual(afterSecond.rows, afterFirst.rows, 'rows unchanged (no re-delivery)');
  assert.equal(storeList(app.store.notifications.list('A', {})).length, storeRows);
  assert.deepEqual(app.store.requests.get('A', req.id), stored, 'request unchanged');
});
