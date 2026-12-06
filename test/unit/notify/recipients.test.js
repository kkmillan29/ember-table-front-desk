// WP-09: recipients and templates (ARCHITECTURE §6).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recipientsFor, render } from '../../../src/notify/index.js';
import { freshStore } from '../../helpers.js';

const request = (over = {}) => ({
  id: 'A-900', tenant: 'A', location: 'A2', requester: 'staff-a', status: 'pending',
  local_time: '2026-11-03 19:00', zone: 'America/New_York', ...over,
});
const EVENTS = ['approval_needed', 'status_update'];

test('approval alert for A1 goes to manager-a1 only', () => {
  const r = request({ location: 'A1', zone: 'Asia/Kolkata' });
  assert.deepEqual(recipientsFor(freshStore(), r, 'approval_needed'), ['manager-a1']);
});

test('approval alert for A2 goes to manager-a2 only', () => {
  // manager-a2's destination is disabled in the seed; it is still a recipient so the
  // failure becomes visible on the outbox row instead of silently vanishing.
  assert.deepEqual(recipientsFor(freshStore(), request(), 'approval_needed'), ['manager-a2']);
});

test('approval alert for B1 goes to manager-b only', () => {
  const r = request({ id: 'B-900', tenant: 'B', location: 'B1', requester: 'manager-b', zone: 'Asia/Kolkata' });
  assert.deepEqual(recipientsFor(freshStore(), r, 'approval_needed'), ['manager-b']);
});

test('no tenant A request ever reaches a tenant B user', () => {
  const store = freshStore();
  const tenantOf = new Map(store.users.list().map((u) => [u.id, u.tenant]));
  for (const location of ['A1', 'A2', 'A3']) {
    for (const event of EVENTS) {
      const ids = recipientsFor(store, request({ location }), event);
      for (const id of ids) {
        assert.notEqual(tenantOf.get(id), 'B', `${location}/${event} reached ${id}`);
      }
    }
  }
});

test('a manager of another tenant at the same location id is not a recipient', () => {
  const store = freshStore({ overlay: { users: [
    { id: 'manager-x', tenant: 'B', role: 'manager', locations: ['A1'], notification_enabled: true },
  ] } });
  const r = request({ location: 'A1', zone: 'Asia/Kolkata' });
  assert.deepEqual(recipientsFor(store, r, 'approval_needed'), ['manager-a1']);
});

test('legacy_alert_targets is never read', () => {
  const dir = fileURLToPath(new URL('../../../src/notify/', import.meta.url));
  const files = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.js'));
  assert.ok(files.length > 0);
  for (const f of files) {
    const src = readFileSync(join(dir, f), 'utf8');
    assert.equal(src.includes('legacy_alert_targets'), false, `found in src/notify/${f}`);
  }
});

test('status update goes to requester only', () => {
  const r = request({ status: 'approved' });
  assert.deepEqual(recipientsFor(freshStore(), r, 'status_update'), ['staff-a']);
});

test('unknown event has no recipients rule and throws', () => {
  assert.throws(() => recipientsFor(freshStore(), request(), 'broadcast'));
});

test('payload has the minimum keys', () => {
  const store = freshStore();
  const userIds = store.users.list().map((u) => u.id);
  const r = request({ note: 'guest allergy: peanuts', status: 'approved' });

  const a = render('approval_needed', r);
  assert.deepEqual(Object.keys(a.payload).sort(), ['event', 'local_time', 'location', 'request_id', 'zone']);
  assert.deepEqual(a.payload, {
    event: 'approval_needed', request_id: 'A-900', location: 'A2',
    local_time: '2026-11-03 19:00', zone: 'America/New_York',
  });

  const s = render('status_update', r);
  assert.deepEqual(Object.keys(s.payload).sort(), ['event', 'location', 'request_id', 'status']);
  assert.deepEqual(s.payload, { event: 'status_update', request_id: 'A-900', location: 'A2', status: 'approved' });

  for (const out of [a, s]) {
    assert.equal(typeof out.text, 'string');
    const all = JSON.stringify(out);
    assert.equal(all.includes('peanuts'), false, 'note leaked');
    assert.equal(all.includes('INERT_PLACEHOLDER_NOT_A_CREDENTIAL'), false, 'config leaked');
    for (const id of userIds) assert.equal(all.includes(id), false, `user id ${id} leaked`);
  }
});

test('render rejects an unknown event', () => {
  assert.throws(() => render('broadcast', request()));
});
