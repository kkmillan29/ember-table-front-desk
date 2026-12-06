// WP-10: outbox, stub transport, delivery and retry (ARCHITECTURE §6).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  enqueue, deliver, retry, dispatchPending, setDestination,
} from '../../../src/notify/index.js';
import { send, sent } from '../../../src/notify/transport-stub.js';
import { lines } from '../../../src/log/index.js';
import { freshStore } from '../../helpers.js';

const request = (over = {}) => ({
  id: 'A-900', tenant: 'A', location: 'A2', requester: 'staff-a', status: 'pending',
  local_time: '2026-11-03 19:00', zone: 'America/New_York', ...over,
});
const a1Request = (over = {}) => request({ id: 'A-901', location: 'A1', zone: 'Asia/Kolkata', ...over });

// --- transport stub ---------------------------------------------------------

test('transport: enabled user ok, disabled user and missing user fail with codes', () => {
  const msg = { id: 'N-x', recipient: 'u', event: 'approval_needed', payload: {}, text: 't' };
  assert.deepEqual(send({ id: 'u', notification_enabled: true }, msg), { ok: true });
  assert.deepEqual(send({ id: 'u', notification_enabled: false }, msg), { ok: false, error: 'destination_disabled' });
  assert.deepEqual(send(null, msg), { ok: false, error: 'unknown_recipient' });
});

// --- enqueue ----------------------------------------------------------------

test('enqueue writes one pending row per recipient and does not deliver', () => {
  const store = freshStore();
  const before = sent.length;
  const rows = enqueue(store, request(), 'approval_needed');
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.equal(row.key, 'A-900:approval_needed:manager-a2');
  assert.equal(row.status, 'pending');
  assert.equal(row.attempts, 0);
  assert.equal(row.last_error, null);
  assert.equal(row.tenant, 'A');
  assert.equal(row.request_id, 'A-900');
  assert.equal(row.location, 'A2');
  assert.equal(row.event, 'approval_needed');
  assert.equal(row.recipient, 'manager-a2');
  assert.equal(typeof row.id, 'string');
  assert.equal(typeof row.text, 'string');
  assert.ok(row.created_at && row.updated_at);
  assert.equal(sent.length, before);
});

test('enqueue twice creates no duplicates', () => {
  const store = freshStore();
  enqueue(store, request(), 'approval_needed');
  enqueue(store, request(), 'status_update');
  const total = store.notifications.list('A').length;
  const again = enqueue(store, request(), 'approval_needed');
  assert.equal(store.notifications.list('A').length, total);
  assert.equal(store.notifications.list('A', { request_id: 'A-900', event: 'approval_needed' }).length, 1);
  assert.equal(again.length, 1, 'returns the existing row per recipient');
});

test('approval_needed with zero recipients returns [] and warns without payload', () => {
  const store = freshStore();
  const start = lines.length;
  const rows = enqueue(store, request({ location: 'A9' }), 'approval_needed');
  assert.deepEqual(rows, []);
  const warn = lines.slice(start).map((l) => JSON.parse(l)).find((l) => l.event === 'no_recipient');
  assert.ok(warn, 'no_recipient warning logged');
  assert.equal(warn.level, 'warn');
  assert.equal(JSON.stringify(warn).includes('2026-11-03 19:00'), false);
});

// --- deliver / retry ----------------------------------------------------------

test('disabled destination gives a visible failed row', () => {
  const store = freshStore();
  const [row] = enqueue(store, request(), 'approval_needed');
  const after = deliver(store, 'A', row.id);
  assert.equal(after.status, 'failed');
  assert.equal(after.last_error, 'destination_disabled');
  assert.equal(after.attempts, 1);
  const listed = store.notifications.list('A', { request_id: 'A-900' });
  assert.equal(listed.length, 1);
  assert.equal(listed[0].status, 'failed');
  assert.equal(listed[0].last_error, 'destination_disabled');
});

test('enable then retry sends it', () => {
  const store = freshStore();
  const [row] = enqueue(store, request(), 'approval_needed');
  deliver(store, 'A', row.id);
  setDestination(store, 'manager-a2', true);
  const res = retry(store, 'A', row.id);
  assert.equal(res.delivered, true);
  assert.equal(res.row.status, 'sent');
  assert.equal(res.row.attempts, 2);
  assert.equal(store.notifications.get('A', row.id).status, 'sent');
});

test('setDestination changes only the runtime user copy', () => {
  const store = freshStore();
  setDestination(store, 'manager-a2', true);
  assert.equal(store.users.get('manager-a2').notification_enabled, true);
  assert.equal(freshStore().users.get('manager-a2').notification_enabled, false);
});

test('retry never touches the request', () => {
  const store = freshStore();
  const r = request();
  const before = structuredClone(r);
  const storedBefore = store.requests.list('A');
  const [row] = enqueue(store, r, 'approval_needed');
  deliver(store, 'A', row.id);
  retry(store, 'A', row.id);
  setDestination(store, 'manager-a2', true);
  retry(store, 'A', row.id);
  assert.deepEqual(r, before);
  assert.deepEqual(store.requests.list('A'), storedBefore);
});

test('retry of a sent row does not resend', () => {
  const store = freshStore();
  const [row] = enqueue(store, a1Request(), 'approval_needed');
  assert.equal(deliver(store, 'A', row.id).status, 'sent');
  const count = sent.length;
  const res = retry(store, 'A', row.id);
  assert.equal(res.delivered, false);
  assert.equal(res.row.status, 'sent');
  assert.equal(res.row.attempts, 1);
  assert.equal(sent.length, count);
});

test('retry of a pending row delivers it', () => {
  const store = freshStore();
  const [row] = enqueue(store, a1Request(), 'approval_needed');
  const res = retry(store, 'A', row.id);
  assert.equal(res.delivered, true);
  assert.equal(res.row.status, 'sent');
});

test('retry across tenants returns null', () => {
  const store = freshStore();
  const [row] = enqueue(store, request(), 'approval_needed');
  assert.equal(retry(store, 'B', row.id), null);
  assert.equal(retry(store, 'A', 'N-does-not-exist'), null);
  assert.equal(deliver(store, 'B', row.id), null);
  assert.equal(store.notifications.get('A', row.id).status, 'pending');
});

test('dispatchPending delivers only pending rows', () => {
  const store = freshStore();
  const [failedRow] = enqueue(store, request(), 'approval_needed');
  deliver(store, 'A', failedRow.id); // manager-a2 disabled -> failed, attempts 1
  const [a1] = enqueue(store, a1Request(), 'approval_needed');
  const [st] = enqueue(store, request(), 'status_update');
  const [b1] = enqueue(store, request({
    id: 'B-900', tenant: 'B', location: 'B1', requester: 'manager-b', zone: 'Asia/Kolkata',
  }), 'approval_needed');

  dispatchPending(store);

  const failed = store.notifications.get('A', failedRow.id);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.attempts, 1, 'failed rows are not retried by the dispatcher');
  assert.equal(store.notifications.get('A', a1.id).status, 'sent');
  assert.equal(store.notifications.get('A', st.id).status, 'sent');
  assert.equal(store.notifications.get('B', b1.id).status, 'sent');
  assert.equal(store.notifications.listAll({ status: 'pending' }).length, 0);
});

test('logs contain no payloads or config', () => {
  const store = freshStore();
  const start = lines.length;
  const r = request();
  enqueue(store, r, 'approval_needed');
  enqueue(store, a1Request(), 'approval_needed');
  enqueue(store, request({ location: 'A9' }), 'approval_needed');
  dispatchPending(store);
  const [row] = store.notifications.list('A', { request_id: 'A-900' });
  setDestination(store, 'manager-a2', true);
  retry(store, 'A', row.id);
  enqueue(store, request({ status: 'approved' }), 'status_update');
  dispatchPending(store);

  const flow = lines.slice(start);
  assert.ok(flow.some((l) => JSON.parse(l).event === 'delivery'), 'deliveries were logged');
  for (const line of flow) {
    for (const banned of ['local_time', '2026-11-03 19:00', 'text', 'INERT_PLACEHOLDER_NOT_A_CREDENTIAL']) {
      assert.equal(line.includes(banned), false, `log line contains ${banned}: ${line}`);
    }
  }
});
