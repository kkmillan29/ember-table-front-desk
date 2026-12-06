import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newApp, errCode, requestsOf, storeList, requestBody, createRequest, notificationsFor } from './_app.js';

test('check 2a: cross-tenant read denied', async () => {
  const { call } = newApp();

  const one = await call('manager-b', 'GET', '/requests/A-101');
  assert.equal(one.status, 404);

  const list = await call('manager-b', 'GET', '/requests');
  assert.equal(list.status, 200);
  const items = requestsOf(list.body);
  assert.ok(Array.isArray(items), 'list body is an array');
  assert.deepEqual(items.filter((r) => r.tenant === 'A' || r.id === 'A-101'), []);
});

test('check 2b: cross-tenant write denied', async () => {
  const { app, call } = newApp();
  const before = structuredClone(app.store.requests.get('A', 'A-101'));

  const approve = await call('manager-b', 'POST', '/requests/A-101/approve');
  assert.equal(approve.status, 404);
  assert.deepEqual(app.store.requests.get('A', 'A-101'), before, 'A-101 unchanged');

  const create = await call('manager-b', 'POST', '/requests', { location: 'A1', local_time: '2026-11-20 19:00' });
  assert.equal(create.status, 404);

  const claimed = await call('staff-a', 'POST', '/requests', {
    location: 'A1', local_time: '2026-11-20 19:00', tenant: 'B',
  });
  assert.equal(claimed.status, 400);
  assert.equal(errCode(claimed.body), 'field_not_allowed');
  assert.deepEqual(storeList(app.store.requests.list('B', {})), [], 'nothing created in tenant B');
});

test('check 2c: cross-tenant notification denied', async () => {
  const { call } = newApp();
  const req = await createRequest(call, 'staff-a', { location: 'A1', local_time: '2026-11-20 19:00' });
  const own = await notificationsFor(call, 'manager-a1', req.id);
  assert.ok(own.rows.length > 0, 'tenant A row exists');
  const rowId = own.rows[0].id;

  const seededRead = await notificationsFor(call, 'manager-b', 'A-101');
  assert.equal(seededRead.status, 200);
  assert.deepEqual(seededRead.rows, []);

  const newRead = await notificationsFor(call, 'manager-b', req.id);
  assert.equal(newRead.status, 200);
  assert.deepEqual(newRead.rows, []);

  const retry = await call('manager-b', 'POST', `/notifications/${rowId}/retry`);
  assert.equal(retry.status, 404);
});

test('check 2c: no notification for a tenant A request is addressed to a tenant B user', async () => {
  const { app, call } = newApp();
  const seed = app.store.users.list();
  const tenantOf = Object.fromEntries(seed.map((u) => [u.id, u.tenant]));

  // Exercise every event type at every tenant A location (staff-a has no A3 access,
  // so manager-a3 creates there).
  const ids = [];
  ids.push((await createRequest(call, 'staff-a', { location: 'A1', local_time: '2026-11-20 19:00' })).id);
  ids.push((await createRequest(call, 'staff-a', { location: 'A2', local_time: '2026-11-20 19:00' })).id);
  ids.push((await createRequest(call, 'manager-a3', { location: 'A3', local_time: '2026-11-20 19:00' })).id);
  await call('manager-a1', 'POST', `/requests/${ids[0]}/approve`);
  await call('manager-a2', 'POST', `/requests/${ids[1]}/reject`);
  await call('manager-a3', 'POST', `/requests/${ids[2]}/approve`);
  const clarify = await call('staff-a', 'POST', '/requests/A-101/clarify', { offset: '-05:00' });
  assert.equal(clarify.status, 200);
  assert.equal(requestBody(clarify.body).time_status, 'resolved');
  await call('manager-a2', 'POST', '/requests/A-101/approve');

  const rows = storeList(app.store.notifications.list('A', {}));
  assert.ok(rows.length >= 7, `expected rows for every event, got ${rows.length}`);
  for (const row of rows) {
    assert.equal(row.tenant, 'A');
    assert.equal(tenantOf[row.recipient], 'A', `row ${row.key} addressed to ${row.recipient}`);
    assert.notEqual(row.recipient, 'manager-b');
  }
  assert.deepEqual(storeList(app.store.notifications.list('B', {})), [], 'no rows filed under tenant B');
});
