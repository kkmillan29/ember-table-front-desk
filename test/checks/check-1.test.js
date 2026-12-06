import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newApp, requestBody, decisionOf, notificationsFor, pairs } from './_app.js';

test('check 1: successful path, create → notification', async () => {
  const { call } = newApp();

  const created = await call('staff-a', 'POST', '/requests', { location: 'A1', local_time: '2026-11-20 19:00' });
  assert.equal(created.status, 201);
  const req = requestBody(created.body);
  assert.equal(req.status, 'pending');
  assert.equal(req.utc, '2026-11-20T13:30:00.000Z');
  assert.equal(req.zone, 'Asia/Kolkata');
  assert.equal(req.tenant, 'A');
  assert.equal(req.requester, 'staff-a');

  const approved = await call('manager-a1', 'POST', `/requests/${req.id}/approve`);
  assert.equal(approved.status, 200);
  assert.equal(approved.body.repeated, false);
  assert.equal(decisionOf(approved.body).request.status, 'approved');

  const { status, rows } = await notificationsFor(call, 'manager-a1', req.id);
  assert.equal(status, 200);
  assert.deepEqual(pairs(rows), [
    'approval_needed->manager-a1:sent',
    'status_update->staff-a:sent',
  ]);
});
