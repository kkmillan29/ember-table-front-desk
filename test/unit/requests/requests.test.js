// WP-07 acceptance: create, get, list, decide (service level, against a booted app store).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshApp } from '../../helpers.js';
import { resolveActor } from '../../../src/identity/index.js';
import * as requests from '../../../src/requests/index.js';

const boot = () => {
  const { store } = freshApp({ overlay: true });
  const as = (id) => resolveActor({ 'x-demo-user': id }, store);
  return { store, as };
};
const A1 = { location: 'A1', local_time: '2026-11-20 19:00' };
const rows = (store, id) => store.notifications.list('A', { request_id: id });
const throwsCode = (fn, status, code) => assert.throws(fn, (e) => e.status === status && e.code === code);

for (const field of ['id', 'tenant', 'requester', 'status', 'decided_by', 'role']) {
  test(`body ${field} is rejected with 400 field_not_allowed`, () => {
    const { store, as } = boot();
    throwsCode(() => requests.create(store, as('staff-a'), { ...A1, [field]: 'x' }), 400, 'field_not_allowed');
  });
}

test('staff create at own location -> pending, resolved, server id, approval_needed enqueued', () => {
  const { store, as } = boot();
  const r = requests.create(store, as('staff-a'), A1);
  assert.equal(r.status, 'pending');
  assert.equal(r.tenant, 'A');
  assert.equal(r.requester, 'staff-a');
  assert.equal(r.zone, 'Asia/Kolkata');
  assert.equal(r.offset, '+05:30');
  assert.equal(r.utc, '2026-11-20T13:30:00.000Z');
  assert.equal(r.time_status, 'resolved');
  assert.match(r.id, /^R-/);
  assert.deepEqual(rows(store, r.id).map((n) => `${n.event}:${n.recipient}:${n.status}`),
    ['approval_needed:manager-a1:sent']);
});

test('create at another tenant location -> 404; unknown location -> 404', () => {
  const { store, as } = boot();
  throwsCode(() => requests.create(store, as('staff-a'), { ...A1, location: 'B1' }), 404, 'not_found');
  throwsCode(() => requests.create(store, as('staff-a'), { ...A1, location: 'ZZ' }), 404, 'not_found');
});

test('create at own-tenant location not assigned -> 403 wrong_location', () => {
  const { store, as } = boot();
  throwsCode(() => requests.create(store, as('staff-a'), { ...A1, location: 'A3' }), 403, 'wrong_location');
});

test('ambiguous time -> 422 with both candidates, nothing stored', () => {
  const { store, as } = boot();
  const before = store.requests.list('A').length;
  assert.throws(() => requests.create(store, as('staff-a'), { location: 'A2', local_time: '2026-11-01 01:30' }),
    (e) => e.status === 422 && e.code === 'ambiguous_local_time' && e.candidates.length === 2
      && e.candidates[0].offset === '-04:00' && e.candidates[1].utc === '2026-11-01T06:30:00.000Z');
  assert.equal(store.requests.list('A').length, before);
});

test('nonexistent, offset_mismatch, invalid time and zone_mismatch -> 422', () => {
  const { store, as } = boot();
  const s = as('staff-a');
  throwsCode(() => requests.create(store, s, { location: 'A2', local_time: '2026-03-08 02:30' }), 422, 'nonexistent_local_time');
  throwsCode(() => requests.create(store, s, { ...A1, offset: '-05:00' }), 422, 'offset_mismatch');
  throwsCode(() => requests.create(store, s, { ...A1, local_time: 'tomorrow' }), 422, 'invalid_time');
  throwsCode(() => requests.create(store, s, { ...A1, zone: 'Asia/Calcutta' }), 422, 'zone_mismatch');
  assert.equal(requests.create(store, s, { ...A1, zone: 'Asia/Kolkata', offset: '+05:30' }).time_status, 'resolved');
});

test('get: own tenant 200 path, other tenant 404, staff reading others 403', () => {
  const { store, as } = boot();
  assert.equal(requests.get(store, as('staff-a'), 'A-101').id, 'A-101');
  throwsCode(() => requests.get(store, as('manager-b'), 'A-101'), 404, 'not_found');
  throwsCode(() => requests.get(store, as('manager-a1'), 'A-101'), 403, 'wrong_location');
});

test('list is filtered by request.read; missing role -> 403', () => {
  const { store, as } = boot();
  requests.create(store, as('staff-a'), A1);
  assert.deepEqual(requests.list(store, as('manager-b')), []);
  assert.deepEqual(requests.list(store, as('manager-a2')).map((r) => r.id), ['A-101']);
  assert.equal(requests.list(store, as('manager-a1')).length, 1);
  throwsCode(() => requests.list(store, as('norole-a')), 403, 'missing_role');
});

test('staff approve -> 403; manager of other location -> 403; other tenant -> 404', () => {
  const { store, as } = boot();
  const r = requests.create(store, as('staff-a'), A1);
  throwsCode(() => requests.decide(store, as('staff-a'), r.id, 'approve'), 403, 'role_not_allowed');
  throwsCode(() => requests.decide(store, as('manager-a3'), r.id, 'approve'), 403, 'wrong_location');
  throwsCode(() => requests.decide(store, as('manager-b'), r.id, 'approve'), 404, 'not_found');
  assert.equal(store.requests.get('A', r.id).status, 'pending');
});

test('approve -> approved + status_update; same decision twice -> repeated, zero new rows', () => {
  const { store, as } = boot();
  const r = requests.create(store, as('staff-a'), A1);
  const first = requests.decide(store, as('manager-a1'), r.id, 'approve');
  assert.equal(first.repeated, false);
  assert.equal(first.request.status, 'approved');
  assert.equal(first.request.decided_by, 'manager-a1');
  const n = rows(store, r.id);
  assert.deepEqual(n.map((x) => `${x.event}:${x.recipient}`).sort(),
    ['approval_needed:manager-a1', 'status_update:staff-a']);
  const second = requests.decide(store, as('manager-a1'), r.id, 'approve');
  assert.equal(second.repeated, true);
  assert.deepEqual(second.request, first.request);
  assert.deepEqual(rows(store, r.id), n);
});

test('opposite decision after a decision -> 409 not_pending', () => {
  const { store, as } = boot();
  const r = requests.create(store, as('staff-a'), A1);
  requests.decide(store, as('manager-a1'), r.id, 'reject');
  throwsCode(() => requests.decide(store, as('manager-a1'), r.id, 'approve'), 409, 'not_pending');
  assert.equal(requests.decide(store, as('manager-a1'), r.id, 'reject').repeated, true);
});

test('approve with unresolved time -> 409; reject is allowed', () => {
  const { store, as } = boot();
  throwsCode(() => requests.decide(store, as('manager-a2'), 'A-101', 'approve'), 409, 'time_unresolved');
  assert.equal(requests.decide(store, as('manager-a2'), 'A-101', 'reject').request.status, 'rejected');
});

test('check order: 404 before 403 before 409', () => {
  const { store, as } = boot();
  // A-101 is unresolved (would be 409) and at A2.
  throwsCode(() => requests.decide(store, as('manager-b'), 'A-101', 'approve'), 404, 'not_found');
  throwsCode(() => requests.decide(store, as('manager-a1'), 'A-101', 'approve'), 403, 'wrong_location');
  throwsCode(() => requests.decide(store, as('staff-a'), 'A-101', 'approve'), 403, 'role_not_allowed');
  throwsCode(() => requests.decide(store, as('manager-a2'), 'A-101', 'approve'), 409, 'time_unresolved');
});

test('failed delivery never changes the decision', () => {
  const { store, as } = boot();
  store.users.update('staff-a', { notification_enabled: false });
  const r = requests.create(store, as('staff-a'), A1);
  const d = requests.decide(store, as('manager-a1'), r.id, 'approve');
  assert.equal(d.request.status, 'approved');
  const s = rows(store, r.id).find((x) => x.event === 'status_update');
  assert.equal(s.status, 'failed');
  assert.equal(store.requests.get('A', r.id).version, d.request.version);
});

test('a failed enqueue rolls back the state change (same atomic step)', () => {
  const { store, as } = boot();
  const r = requests.create(store, as('staff-a'), A1);
  // Same store state, but the outbox insert throws inside the atomic step.
  const badStore = Object.freeze({ ...store,
    notifications: Object.freeze({ ...store.notifications, insertIfAbsent: () => { throw new Error('boom'); } }) });
  assert.throws(() => requests.decide(badStore, as('manager-a1'), r.id, 'approve'), /boom/);
  assert.equal(store.requests.get('A', r.id).status, 'pending');
});
