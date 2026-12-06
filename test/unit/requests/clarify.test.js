// WP-08 acceptance: clarify(store, actor, id, {offset}).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshApp } from '../../helpers.js';
import { resolveActor } from '../../../src/identity/index.js';
import * as requests from '../../../src/requests/index.js';

const boot = () => {
  const { store } = freshApp();
  return { store, as: (id) => resolveActor({ 'x-demo-user': id }, store) };
};
const throwsCode = (fn, status, code) => assert.throws(fn, (e) => e.status === status && e.code === code);
const approvalRows = (store) => store.notifications.list('A', { request_id: 'A-101', event: 'approval_needed' });

test('seeded A-101 boots as needs_clarification with no utc', () => {
  const { store } = boot();
  const r = store.requests.get('A', 'A-101');
  assert.equal(r.time_status, 'needs_clarification');
  assert.equal(r.utc, null);
  assert.equal(approvalRows(store).length, 0);
});

test('A-101 + -05:00 -> resolved 06:30Z, approval_needed enqueued once', () => {
  const { store, as } = boot();
  const r = requests.clarify(store, as('staff-a'), 'A-101', { offset: '-05:00' });
  assert.equal(r.utc, '2026-11-01T06:30:00.000Z');
  assert.equal(r.offset, '-05:00');
  assert.equal(r.zone, 'America/New_York');
  assert.equal(r.local_time, '2026-11-01 01:30');
  assert.equal(r.time_status, 'resolved');
  assert.equal(r.status, 'pending');
  const n = approvalRows(store);
  assert.deepEqual(n.map((x) => x.recipient), ['manager-a2']);
});

test('same offset again -> no-op (no version change, no new rows)', () => {
  const { store, as } = boot();
  const first = requests.clarify(store, as('staff-a'), 'A-101', { offset: '-05:00' });
  const again = requests.clarify(store, as('manager-a2'), 'A-101', { offset: '-05:00' });
  assert.deepEqual(again, first);
  assert.equal(approvalRows(store).length, 1);
});

test('different offset after resolve -> 409 already_resolved', () => {
  const { store, as } = boot();
  requests.clarify(store, as('staff-a'), 'A-101', { offset: '-05:00' });
  throwsCode(() => requests.clarify(store, as('staff-a'), 'A-101', { offset: '-04:00' }), 409, 'already_resolved');
});

test('impossible offset -> 422 offset_mismatch; malformed -> 422 invalid_time; missing -> 400', () => {
  const { store, as } = boot();
  throwsCode(() => requests.clarify(store, as('staff-a'), 'A-101', { offset: '+05:30' }), 422, 'offset_mismatch');
  throwsCode(() => requests.clarify(store, as('staff-a'), 'A-101', { offset: 'noon' }), 422, 'invalid_time');
  throwsCode(() => requests.clarify(store, as('staff-a'), 'A-101', {}), 400, 'invalid_body');
  assert.equal(store.requests.get('A', 'A-101').time_status, 'needs_clarification');
});

test('manager-b -> 404; manager of another location -> 403', () => {
  const { store, as } = boot();
  throwsCode(() => requests.clarify(store, as('manager-b'), 'A-101', { offset: '-05:00' }), 404, 'not_found');
  throwsCode(() => requests.clarify(store, as('manager-a1'), 'A-101', { offset: '-05:00' }), 403, 'wrong_location');
});

test('rejected request with unresolved time cannot be clarified -> 409 not_pending', () => {
  const { store, as } = boot();
  requests.decide(store, as('manager-a2'), 'A-101', 'reject');
  throwsCode(() => requests.clarify(store, as('staff-a'), 'A-101', { offset: '-05:00' }), 409, 'not_pending');
});
