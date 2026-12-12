// WP-11 acceptance: createApp / routes / status codes / response shapes (ARCHITECTURE §4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshApp, call, loadSeed } from '../../helpers.js';
import { createApp, startServer } from '../../../src/api/index.js';

const A1 = { location: 'A1', local_time: '2026-11-20 19:00' };
const create = (app, body = A1, user = 'staff-a') => call(app, user, 'POST', '/requests', body);

test('startup refuses a notification mode other than local_stub', () => {
  assert.throws(() => createApp(loadSeed(), { NOTIFICATION_MODE: 'sms' }), /NOTIFICATION_MODE must be local_stub/);
  const seed = loadSeed();
  delete seed.config.notification_mode;
  assert.throws(() => createApp(seed, {}), /NOTIFICATION_MODE/);
});

test('startup refuses an unresolvable location zone', () => {
  const seed = loadSeed();
  seed.locations[0].zone = 'Mars/Olympus';
  assert.throws(() => createApp(seed, {}), /unresolvable time zones/);
});

test('overlay is loaded only when DEMO_OVERLAY is exactly 1', () => {
  assert.equal(freshApp().store.users.get('norole-a'), null);
  assert.equal(freshApp({ env: { DEMO_OVERLAY: 'true' } }).store.users.get('norole-a'), null);
  assert.equal(freshApp({ overlay: true }).store.users.get('norole-a').id, 'norole-a');
});

test('POST /requests 201 returns the request object', () => {
  const res = create(freshApp());
  assert.equal(res.status, 201);
  assert.equal(res.body.status, 'pending');
  assert.equal(res.body.utc, '2026-11-20T13:30:00.000Z');
});

test('POST /requests accepts a raw JSON string body; malformed JSON -> 400 bad_json', () => {
  const app = freshApp();
  assert.equal(create(app, JSON.stringify(A1)).status, 201);
  const bad = create(app, '{"location":');
  assert.equal(bad.status, 400);
  assert.deepEqual(Object.keys(bad.body).sort(), ['error', 'message']);
  assert.equal(bad.body.error, 'bad_json');
  assert.equal(create(app, '[1,2]').body.error, 'invalid_body');
});

for (const field of ['id', 'tenant', 'requester', 'status', 'decided_by', 'role']) {
  test(`body field ${field} -> 400 field_not_allowed on every body route`, () => {
    const app = freshApp();
    assert.equal(create(app, { ...A1, [field]: 'B' }).body.error, 'field_not_allowed');
    const r = call(app, 'manager-a2', 'POST', '/requests/A-101/reject', { [field]: 'x' });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'field_not_allowed');
    assert.equal(app.store.requests.get('A', 'A-101').status, 'pending');
    assert.equal(call(app, 'staff-a', 'PUT', '/me/notification-destination', { enabled: true, [field]: 'x' }).status, 400);
  });
}

test('POST /requests 422 ambiguous body shape', () => {
  const res = create(freshApp(), { location: 'A2', local_time: '2026-11-01 01:30' });
  assert.equal(res.status, 422);
  assert.deepEqual(res.body, {
    error: 'ambiguous_local_time',
    message: res.body.message,
    candidates: [
      { offset: '-04:00', utc: '2026-11-01T05:30:00.000Z' },
      { offset: '-05:00', utc: '2026-11-01T06:30:00.000Z' },
    ],
  });
});

test('401 without or with unknown X-Demo-User; 404 unknown route', () => {
  const app = freshApp();
  assert.deepEqual([call(app, null, 'GET', '/requests').status, call(app, 'ghost', 'GET', '/requests').status], [401, 401]);
  assert.equal(call(app, null, 'GET', '/requests').body.error, 'unauthenticated');
  assert.equal(call(app, 'staff-a', 'GET', '/nope').status, 404);
  assert.equal(call(app, 'staff-a', 'DELETE', '/requests').status, 404);
});

test('header name is case-insensitive', () => {
  const app = freshApp();
  assert.equal(app.handle({ method: 'GET', path: '/requests', headers: { 'X-Demo-User': 'staff-a' } }).status, 200);
});

test('GET /requests -> {requests}; GET /requests/:id -> request; 404 cross-tenant; 403 missing role', () => {
  const app = freshApp({ overlay: true });
  assert.deepEqual(call(app, 'staff-a', 'GET', '/requests').body.requests.map((r) => r.id), ['A-101']);
  assert.deepEqual(call(app, 'manager-b', 'GET', '/requests').body, { requests: [] });
  assert.equal(call(app, 'staff-a', 'GET', '/requests/A-101').body.id, 'A-101');
  assert.equal(call(app, 'manager-b', 'GET', '/requests/A-101').status, 404);
  assert.equal(call(app, 'manager-b', 'GET', '/requests/nope').status, 404);
  const nr = call(app, 'norole-a', 'GET', '/requests');
  assert.deepEqual([nr.status, nr.body.error], [403, 'missing_role']);
});

test('approve/reject -> {request, repeated}; 403/404/409 codes', () => {
  const app = freshApp();
  const id = create(app).body.id;
  assert.equal(call(app, 'staff-a', 'POST', `/requests/${id}/approve`).status, 403);
  assert.equal(call(app, 'manager-a3', 'POST', `/requests/${id}/approve`).body.error, 'wrong_location');
  assert.equal(call(app, 'manager-b', 'POST', `/requests/${id}/approve`).status, 404);
  const ok = call(app, 'manager-a1', 'POST', `/requests/${id}/approve`);
  assert.equal(ok.status, 200);
  assert.deepEqual(Object.keys(ok.body).sort(), ['repeated', 'request']);
  assert.equal(ok.body.repeated, false);
  assert.equal(call(app, 'manager-a1', 'POST', `/requests/${id}/approve`).body.repeated, true);
  const opp = call(app, 'manager-a1', 'POST', `/requests/${id}/reject`);
  assert.deepEqual([opp.status, opp.body.error], [409, 'not_pending']);
  const early = call(app, 'manager-a2', 'POST', '/requests/A-101/approve');
  assert.deepEqual([early.status, early.body.error], [409, 'time_unresolved']);
});

test('clarify -> request object; 409 already_resolved; 422 offset_mismatch', () => {
  const app = freshApp();
  const r = call(app, 'staff-a', 'POST', '/requests/A-101/clarify', { offset: '-05:00' });
  assert.equal(r.status, 200);
  assert.equal(r.body.time_status, 'resolved');
  assert.equal(call(app, 'staff-a', 'POST', '/requests/A-101/clarify', { offset: '-04:00' }).status, 409);
  const app2 = freshApp();
  assert.equal(call(app2, 'staff-a', 'POST', '/requests/A-101/clarify', { offset: '+01:00' }).body.error, 'offset_mismatch');
});

test('GET /notifications?request= -> {notifications}, scoped by authz', () => {
  const app = freshApp();
  const id = create(app, { location: 'A2', local_time: '2026-11-20 19:00' }).body.id;
  const mine = call(app, 'manager-a2', 'GET', `/notifications?request=${id}`);
  assert.equal(mine.status, 200);
  assert.deepEqual(mine.body.notifications.map((n) => `${n.recipient}:${n.status}:${n.last_error}`),
    ['manager-a2:failed:destination_disabled']);
  assert.deepEqual(call(app, 'manager-b', 'GET', `/notifications?request=${id}`).body, { notifications: [] });
  assert.deepEqual(call(app, 'manager-a1', 'GET', `/notifications?request=${id}`).body, { notifications: [] });
  assert.deepEqual(call(app, 'staff-a', 'GET', `/notifications?request=${id}`).body, { notifications: [] });
});

test('retry -> {notification, delivered}; 404 cross-tenant; 403 staff; destination toggle', () => {
  const app = freshApp();
  const id = create(app, { location: 'A2', local_time: '2026-11-20 19:00' }).body.id;
  const row = call(app, 'manager-a2', 'GET', `/notifications?request=${id}`).body.notifications[0];
  assert.equal(call(app, 'manager-b', 'POST', `/notifications/${row.id}/retry`).status, 404);
  assert.equal(call(app, 'staff-a', 'POST', `/notifications/${row.id}/retry`).status, 403);
  assert.equal(call(app, 'manager-a2', 'POST', '/notifications/N-999/retry').status, 404);
  const still = call(app, 'manager-a2', 'POST', `/notifications/${row.id}/retry`);
  assert.deepEqual([still.status, still.body.delivered, still.body.notification.status], [200, false, 'failed']);
  const put = call(app, 'manager-a2', 'PUT', '/me/notification-destination', { enabled: true });
  assert.deepEqual([put.status, put.body], [200, { user_id: 'manager-a2', enabled: true }]);
  assert.equal(call(app, 'manager-a2', 'PUT', '/me/notification-destination', { enabled: 'yes' }).status, 400);
  const sent = call(app, 'manager-a2', 'POST', `/notifications/${row.id}/retry`);
  assert.deepEqual([sent.body.delivered, sent.body.notification.status, sent.body.notification.attempts], [true, 'sent', 3]);
  const again = call(app, 'manager-a2', 'POST', `/notifications/${row.id}/retry`);
  assert.deepEqual([again.status, again.body.delivered, again.body.notification.attempts], [200, false, 3]);
  assert.equal(app.store.requests.get('A', id).status, 'pending');
});

test('PUT destination requires a role (403 missing_role)', () => {
  const app = freshApp({ overlay: true });
  const r = call(app, 'norole-a', 'PUT', '/me/notification-destination', { enabled: true });
  assert.deepEqual([r.status, r.body.error], [403, 'missing_role']);
});

test('undecodable path id -> 404, not 500', () => {
  const app = freshApp();
  const r = app.handle({ method: 'GET', path: '/requests/%E0%A4%A', headers: { 'x-demo-user': 'staff-a' } });
  assert.equal(r.status, 404);
});

test('POST /requests without location -> 400 invalid_body', () => {
  const r = create(freshApp(), { local_time: '2026-11-20 19:00' });
  assert.deepEqual([r.status, r.body.error], [400, 'invalid_body']);
});

test('paths that are not a single-slash absolute path -> 404', () => {
  const app = freshApp();
  for (const path of ['//', '//x/requests', 'requests', '/requests/%2e%2e/requests']) {
    assert.equal(call(app, 'staff-a', 'GET', path).status, 404, path);
  }
});

test('retry by a role-less actor -> 403 missing_role whether or not the row exists', () => {
  const app = freshApp({ overlay: true });
  const id = create(app, { location: 'A2', local_time: '2026-11-20 19:00' }).body.id;
  const row = app.store.notifications.list('A', { request_id: id })[0];
  for (const nid of [row.id, 'N-999']) {
    const r = call(app, 'norole-a', 'POST', `/notifications/${nid}/retry`);
    assert.deepEqual([r.status, r.body.error], [403, 'missing_role']);
  }
});

test('startServer answers 413 for an oversized body', async () => {
  const server = startServer(freshApp(), 0);
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/requests`, {
      method: 'POST', headers: { 'x-demo-user': 'staff-a' }, body: 'x'.repeat(200 * 1024),
    });
    assert.equal(res.status, 413);
    assert.equal((await res.json()).error, 'body_too_large');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('startServer binds to 127.0.0.1 and serves JSON', async () => {
  const server = startServer(freshApp(), 0);
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const { address, port } = server.address();
    assert.equal(address, '127.0.0.1');
    const res = await fetch(`http://127.0.0.1:${port}/requests`, {
      method: 'POST', headers: { 'x-demo-user': 'staff-a', 'content-type': 'application/json' },
      body: JSON.stringify(A1),
    });
    assert.equal(res.status, 201);
    assert.equal((await res.json()).status, 'pending');
    const bad = await fetch(`http://127.0.0.1:${port}/requests`, {
      method: 'POST', headers: { 'x-demo-user': 'staff-a' }, body: '{oops',
    });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error, 'bad_json');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

// wp-15-16-w0: §12 routes are registered. Unmatched paths are 404 before identity runs, so a
// 401 without a header proves the route matched; this stays true once the features land.
test('§12 waitlist and closure routes are routed through identity', () => {
  const app = freshApp();
  const routed = [
    ['POST', '/locations/A1/waitlist'], ['GET', '/locations/A1/waitlist'],
    ['POST', '/waitlist/W-1/seated'], ['POST', '/waitlist/W-1/left'],
    ['POST', '/locations/A1/closures'], ['GET', '/locations/A1/closures'],
  ];
  for (const [method, path] of routed) {
    assert.equal(call(app, null, method, path).status, 401, `${method} ${path}`);
  }
  const unrouted = [
    ['DELETE', '/locations/A1/waitlist'], ['GET', '/waitlist/W-1/seated'], ['POST', '/waitlist/W-1/gone'],
    ['POST', '/locations/A1/waitlist/extra'], ['PUT', '/locations/A1/closures'], ['POST', '/waitlist/W-1'],
  ];
  for (const [method, path] of unrouted) {
    assert.equal(call(app, null, method, path).status, 404, `${method} ${path}`);
  }
});
