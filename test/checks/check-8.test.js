import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newApp, requestBody, decisionOf, retryOf, destinationOf, createRequest, notificationsFor } from './_app.js';

const findRow = (rows, event, recipient) => {
  const hit = rows.filter((r) => r.event === event && r.recipient === recipient);
  assert.equal(hit.length, 1, `exactly one ${event}->${recipient} row`);
  return hit[0];
};

test('check 8a: disabled destination → visible failure → retry after enabling, no state change repeated (approval alert)', async () => {
  const { app, call } = newApp();
  const req = await createRequest(call, 'staff-a', { location: 'A2', local_time: '2026-11-20 19:00' });

  const { status, rows } = await notificationsFor(call, 'manager-a2', req.id);
  assert.equal(status, 200);
  const row = findRow(rows, 'approval_needed', 'manager-a2');
  assert.equal(row.status, 'failed');
  assert.equal(row.last_error, 'destination_disabled');
  assert.equal(row.attempts, 1);
  const before = structuredClone(app.store.requests.get('A', req.id));
  assert.equal(before.status, 'pending');

  const enable = await call('manager-a2', 'PUT', '/me/notification-destination', { enabled: true });
  assert.equal(enable.status, 200);
  assert.deepEqual(destinationOf(enable.body), { user_id: 'manager-a2', enabled: true });

  const retry = await call('manager-a2', 'POST', `/notifications/${row.id}/retry`);
  assert.equal(retry.status, 200);
  assert.equal(retryOf(retry.body).delivered, true);
  const retried = findRow((await notificationsFor(call, 'manager-a2', req.id)).rows, 'approval_needed', 'manager-a2');
  assert.equal(retried.status, 'sent');
  assert.equal(retried.attempts, 2);

  const get = await call('manager-a2', 'GET', `/requests/${req.id}`);
  assert.equal(get.status, 200);
  assert.equal(requestBody(get.body).status, 'pending');
  assert.equal(requestBody(get.body).version, before.version);
  assert.deepEqual(app.store.requests.get('A', req.id), before, 'request deep-equal after retry');

  const again = await call('manager-a2', 'POST', `/notifications/${row.id}/retry`);
  assert.equal(again.status, 200);
  assert.equal(retryOf(again.body).delivered, false);
  const sentRow = findRow((await notificationsFor(call, 'manager-a2', req.id)).rows, 'approval_needed', 'manager-a2');
  assert.equal(sentRow.attempts, 2, 'retrying a sent row delivers nothing new');
});

test('check 8b: same, for a status update after a decision', async () => {
  const { app, call } = newApp();
  const off = await call('staff-a', 'PUT', '/me/notification-destination', { enabled: false });
  assert.equal(off.status, 200);
  assert.deepEqual(destinationOf(off.body), { user_id: 'staff-a', enabled: false });
  const req = await createRequest(call, 'staff-a', { location: 'A1', local_time: '2026-11-22 19:00' });

  const approve = await call('manager-a1', 'POST', `/requests/${req.id}/approve`);
  assert.equal(approve.status, 200, 'not 502, not rolled back');
  assert.equal(decisionOf(approve.body).request.status, 'approved');
  const approved = structuredClone(app.store.requests.get('A', req.id));
  assert.equal(approved.status, 'approved');

  const row = findRow((await notificationsFor(call, 'manager-a1', req.id)).rows, 'status_update', 'staff-a');
  assert.equal(row.status, 'failed');
  assert.equal(row.last_error, 'destination_disabled');
  assert.equal(row.attempts, 1);

  const on = await call('staff-a', 'PUT', '/me/notification-destination', { enabled: true });
  assert.equal(on.status, 200);
  assert.deepEqual(destinationOf(on.body), { user_id: 'staff-a', enabled: true });
  const retry = await call('manager-a1', 'POST', `/notifications/${row.id}/retry`);
  assert.equal(retry.status, 200);
  assert.equal(retryOf(retry.body).delivered, true);
  const retried = findRow((await notificationsFor(call, 'manager-a1', req.id)).rows, 'status_update', 'staff-a');
  assert.equal(retried.status, 'sent');
  assert.equal(retried.attempts, 2);

  const get = await call('manager-a1', 'GET', `/requests/${req.id}`);
  assert.equal(get.status, 200);
  const now = requestBody(get.body);
  assert.equal(now.status, 'approved');
  assert.equal(now.decided_at, approved.decided_at);
  assert.equal(now.version, approved.version);
  assert.deepEqual(app.store.requests.get('A', req.id), approved, 'request deep-equal after retry');
});
