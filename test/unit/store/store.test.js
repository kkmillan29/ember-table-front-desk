import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../../src/store/index.js';
import { HttpError } from '../../../src/errors.js';
import { loadSeed, loadOverlay, freshStore } from '../../helpers.js';

const newRequest = (over = {}) => ({
  id: 'A-200', location: 'A1', requester: 'staff-a', status: 'pending',
  local_time: '2026-11-20 19:00', zone: 'Asia/Kolkata', offset: '+05:30',
  utc: '2026-11-20T13:30:00.000Z', time_status: 'resolved', ...over,
});
const newRow = (over = {}) => ({
  key: 'A-101:approval_needed:manager-a2', tenant: 'A', request_id: 'A-101',
  event: 'approval_needed', recipient: 'manager-a2', payload: { request_id: 'A-101' },
  status: 'pending', attempts: 0, last_error: null, ...over,
});
const conflict = (err) => err instanceof HttpError && err.status === 409 && err.code === 'conflict';

// --- seed loading -----------------------------------------------------------

test('seeded requests load as given plus utc:null, time_status:unchecked, version:1', () => {
  const store = freshStore();
  const seeded = loadSeed().requests[0];
  assert.deepEqual(store.requests.get('A', 'A-101'), {
    ...seeded, utc: null, time_status: 'unchecked', version: 1,
  });
});

test('requests.get("B", "A-101") returns null', () => {
  assert.equal(freshStore().requests.get('B', 'A-101'), null);
});

test('requests.list is tenant-scoped', () => {
  const store = freshStore();
  assert.deepEqual(store.requests.list('B').map((r) => r.id), []);
  assert.deepEqual(store.requests.list('A').map((r) => r.id), ['A-101']);
});

test('requests.list filters by field equality and by array membership', () => {
  const store = freshStore();
  store.requests.insert('A', newRequest({ id: 'A-201', location: 'A1' }));
  store.requests.insert('A', newRequest({ id: 'A-202', location: 'A3', requester: 'manager-a3' }));
  assert.deepEqual(store.requests.list('A', { location: 'A1' }).map((r) => r.id), ['A-201']);
  assert.deepEqual(store.requests.list('A', { location: ['A1', 'A2'] }).map((r) => r.id).sort(), ['A-101', 'A-201']);
  assert.deepEqual(store.requests.list('A', { requester: 'manager-a3' }).map((r) => r.id), ['A-202']);
  assert.deepEqual(store.requests.list('B', { location: ['A1', 'A2', 'A3'] }), []);
});

test('locations and users come from the seed', () => {
  const store = freshStore();
  assert.deepEqual(store.locations.get('A2'), { id: 'A2', tenant: 'A', zone: 'America/New_York' });
  assert.equal(store.locations.get('ZZ'), null);
  assert.equal(store.users.get('manager-a2').notification_enabled, false);
  assert.equal(store.users.get('nobody'), null);
  assert.deepEqual(store.users.list().map((u) => u.id),
    ['staff-a', 'manager-a1', 'manager-a2', 'manager-a3', 'manager-b']);
});

test('overlay users are appended to users; without overlay they are absent', () => {
  assert.equal(freshStore().users.get('norole-a'), null);
  const store = freshStore({ overlay: true });
  const ids = store.users.list().map((u) => u.id);
  assert.deepEqual(ids.slice(-2), ['norole-a', 'owner-a']);
  assert.equal(ids.length, 7);
  assert.equal(store.users.get('norole-a').role, undefined);
  assert.equal(freshStore().users.get('owner-a'), null);
  assert.deepEqual(store.users.get('owner-a'), { id: 'owner-a', tenant: 'A', role: 'owner', locations: ['A1', 'A2', 'A3'] });
});

test('an overlay user that duplicates a seed user id is refused', () => {
  assert.throws(() => createStore(loadSeed(), { users: [{ id: 'manager-a1', tenant: 'B', role: 'manager', locations: ['B1'] }] }));
});

test('legacy_alert_targets and config are not exposed by the store', () => {
  const store = freshStore();
  assert.equal(store.legacy_alert_targets, undefined);
  assert.equal(store.config, undefined);
});

// --- tenant scoping of exported functions -----------------------------------

test('no exported function reads tenant-owned data without tenantId', () => {
  const store = freshStore();
  const tenantRepos = { requests: store.requests, notifications: store.notifications };
  // listAll is the one documented exception (startup crash recovery only, ARCHITECTURE §4).
  const exempt = new Set(['notifications.listAll']);
  for (const [repoName, repo] of Object.entries(tenantRepos)) {
    for (const [fnName, fn] of Object.entries(repo)) {
      const name = `${repoName}.${fnName}`;
      if (exempt.has(name) || fnName === 'insertIfAbsent') continue;
      assert.equal(typeof fn, 'function');
      const src = fn.toString();
      const firstParam = src.slice(src.indexOf('(') + 1).split(/[,)]/)[0].trim();
      assert.equal(firstParam, 'tenantId', `${name} must take tenantId first`);
      assert.throws(() => fn(undefined, 'A-101', 1, {}), /tenantId/, `${name} must reject a missing tenantId`);
    }
  }
  // insertIfAbsent takes a row that must carry its tenant.
  assert.throws(() => store.notifications.insertIfAbsent(newRow({ tenant: undefined })), /tenant/);
});

test('tenant-scoped functions do not return or change another tenant\'s records', () => {
  const store = freshStore();
  assert.throws(() => store.requests.update('B', 'A-101', 1, { status: 'approved' }),
    (err) => err instanceof HttpError && err.status === 404);
  assert.equal(store.requests.get('A', 'A-101').status, 'pending');

  const { row } = store.notifications.insertIfAbsent(newRow());
  assert.equal(store.notifications.get('B', row.id), null);
  assert.deepEqual(store.notifications.list('B'), []);
  assert.throws(() => store.notifications.update('B', row.id, { status: 'sent' }),
    (err) => err instanceof HttpError && err.status === 404);
  assert.equal(store.notifications.get('A', row.id).status, 'pending');
});

test('requests.insert refuses a record claiming another tenant', () => {
  const store = freshStore();
  assert.throws(() => store.requests.insert('A', newRequest({ tenant: 'B' })), /tenant/);
});

// --- notifications ------------------------------------------------------------

test('notifications.insertIfAbsent with a duplicate key returns inserted:false', () => {
  const store = freshStore();
  const first = store.notifications.insertIfAbsent(newRow());
  assert.equal(first.inserted, true);
  const second = store.notifications.insertIfAbsent(newRow({ payload: { different: true } }));
  assert.equal(second.inserted, false);
  assert.equal(second.row.id, first.row.id);
  assert.deepEqual(second.row.payload, { request_id: 'A-101' });
  assert.equal(store.notifications.list('A').length, 1);
});

test('insertIfAbsent requires a key', () => {
  assert.throws(() => freshStore().notifications.insertIfAbsent(newRow({ key: undefined })), /key/);
});

test('notifications.list filters; listAll filters by status across tenants', () => {
  const store = freshStore();
  store.notifications.insertIfAbsent(newRow());
  const { row: b } = store.notifications.insertIfAbsent(newRow({
    key: 'B-1:approval_needed:manager-b', tenant: 'B', request_id: 'B-1', recipient: 'manager-b',
  }));
  store.notifications.update('B', b.id, { status: 'failed' });
  assert.deepEqual(store.notifications.list('A', { request_id: 'A-101' }).map((r) => r.recipient), ['manager-a2']);
  assert.deepEqual(store.notifications.list('A', { request_id: 'other' }), []);
  assert.deepEqual(store.notifications.listAll({ status: 'pending' }).map((r) => r.tenant), ['A']);
  assert.deepEqual(store.notifications.listAll({ status: 'failed' }).map((r) => r.tenant), ['B']);
  assert.equal(store.notifications.listAll().length, 2);
});

test('notifications.update cannot change id, key or tenant', () => {
  const store = freshStore();
  const { row } = store.notifications.insertIfAbsent(newRow());
  for (const field of ['id', 'key', 'tenant']) {
    assert.throws(() => store.notifications.update('A', row.id, { [field]: 'x' }), new RegExp(field));
  }
});

// --- versioned update ---------------------------------------------------------

test('requests.update with the current version applies the patch and bumps version', () => {
  const store = freshStore();
  const updated = store.requests.update('A', 'A-101', 1, { status: 'rejected' });
  assert.equal(updated.status, 'rejected');
  assert.equal(updated.version, 2);
  assert.equal(store.requests.get('A', 'A-101').version, 2);
});

test('stale expectedVersion -> 409 conflict, nothing changes', () => {
  const store = freshStore();
  store.requests.update('A', 'A-101', 1, { offset: '-05:00' });
  assert.throws(() => store.requests.update('A', 'A-101', 1, { status: 'approved' }), conflict);
  const r = store.requests.get('A', 'A-101');
  assert.equal(r.status, 'pending');
  assert.equal(r.version, 2);
});

test('requests.update cannot change id, tenant or version through the patch', () => {
  const store = freshStore();
  for (const field of ['id', 'tenant', 'version']) {
    assert.throws(() => store.requests.update('A', 'A-101', 1, { [field]: 'x' }), new RegExp(field));
  }
  assert.equal(store.requests.get('A', 'A-101').version, 1);
});

test('inserting a duplicate request id -> 409 conflict', () => {
  const store = freshStore();
  assert.throws(() => store.requests.insert('A', newRequest({ id: 'A-101' })), conflict);
});

test('inserted requests get tenant and version 1', () => {
  const store = freshStore();
  const r = store.requests.insert('A', newRequest());
  assert.equal(r.tenant, 'A');
  assert.equal(r.version, 1);
});

// --- atomically ---------------------------------------------------------------

test('atomically rolls back all writes if fn throws', () => {
  const store = freshStore();
  const before = {
    requests: store.requests.list('A'),
    notifications: store.notifications.listAll(),
    user: store.users.get('manager-a2'),
  };
  assert.throws(() => store.atomically((s) => {
    s.requests.update('A', 'A-101', 1, { status: 'approved' });
    s.requests.insert('A', newRequest());
    s.notifications.insertIfAbsent(newRow());
    s.users.update('manager-a2', { notification_enabled: true });
    throw new Error('boom');
  }), /boom/);
  assert.deepEqual(store.requests.list('A'), before.requests);
  assert.deepEqual(store.notifications.listAll(), before.notifications);
  assert.deepEqual(store.users.get('manager-a2'), before.user);
  // The rolled-back key is free again.
  assert.equal(store.notifications.insertIfAbsent(newRow()).inserted, true);
});

test('atomically commits and returns the fn result when fn succeeds', () => {
  const store = freshStore();
  const result = store.atomically((s) => {
    const r = s.requests.update('A', 'A-101', 1, { status: 'rejected' });
    s.notifications.insertIfAbsent(newRow({ event: 'status_update', key: 'A-101:status_update:staff-a', recipient: 'staff-a' }));
    return r.version;
  });
  assert.equal(result, 2);
  assert.equal(store.requests.get('A', 'A-101').status, 'rejected');
  assert.equal(store.notifications.list('A').length, 1);
});

test('atomically refuses an async fn and rolls back', () => {
  const store = freshStore();
  assert.throws(() => store.atomically(async (s) => {
    s.requests.update('A', 'A-101', 1, { status: 'approved' });
  }), /synchronous/);
  assert.equal(store.requests.get('A', 'A-101').status, 'pending');
});

test('a nested atomically that throws rolls back the outer step too', () => {
  const store = freshStore();
  assert.throws(() => store.atomically((s) => {
    s.requests.update('A', 'A-101', 1, { status: 'approved' });
    s.atomically(() => { throw new Error('inner'); });
  }), /inner/);
  assert.equal(store.requests.get('A', 'A-101').status, 'pending');
});

test('a nested atomically that throws is rolled back even when the outer fn catches the error', () => {
  const store = freshStore();
  store.atomically((s) => {
    s.requests.insert('A', newRequest({ id: 'A-300' }));
    try {
      s.atomically(() => {
        s.requests.update('A', 'A-101', 1, { status: 'approved' });
        s.notifications.insertIfAbsent(newRow());
        throw new Error('inner');
      });
    } catch { /* outer step carries on */ }
  });
  assert.equal(store.requests.get('A', 'A-101').status, 'pending');
  assert.equal(store.requests.get('A', 'A-101').version, 1);
  assert.deepEqual(store.notifications.listAll(), []);
  assert.equal(store.requests.get('A', 'A-300').id, 'A-300', 'outer writes are kept');
});

test('atomically rejects an async fn before running any of it', () => {
  const store = freshStore();
  let ran = false;
  assert.throws(() => store.atomically(async () => { ran = true; }), /synchronous/);
  assert.equal(ran, false);
});

// --- deep copies ----------------------------------------------------------------

test('seed objects are deep-copied: mutating the store does not mutate the fixture', () => {
  const seed = loadSeed();
  const snapshot = structuredClone(seed);
  const store = createStore(seed, loadOverlay());
  store.requests.update('A', 'A-101', 1, { status: 'approved', offset: '-05:00' });
  store.users.update('manager-a2', { notification_enabled: true });
  store.requests.insert('A', newRequest());
  assert.deepEqual(seed, snapshot);
  assert.deepEqual(loadSeed(), snapshot, 'fixture file on disk unchanged');
});

test('mutating the seed after createStore does not change the store', () => {
  const seed = loadSeed();
  const store = createStore(seed);
  seed.requests[0].status = 'approved';
  seed.users[2].notification_enabled = true;
  seed.locations[1].zone = 'Asia/Kolkata';
  assert.equal(store.requests.get('A', 'A-101').status, 'pending');
  assert.equal(store.users.get('manager-a2').notification_enabled, false);
  assert.equal(store.locations.get('A2').zone, 'America/New_York');
});

test('returned records are copies: mutating them does not change the store', () => {
  const store = freshStore();
  store.requests.get('A', 'A-101').status = 'approved';
  store.requests.list('A')[0].status = 'approved';
  store.users.get('manager-a1').locations.push('A2');
  store.locations.get('A2').zone = 'UTC';
  const { row } = store.notifications.insertIfAbsent(newRow());
  row.status = 'sent';
  assert.equal(store.requests.get('A', 'A-101').status, 'pending');
  assert.deepEqual(store.users.get('manager-a1').locations, ['A1']);
  assert.equal(store.locations.get('A2').zone, 'America/New_York');
  assert.equal(store.notifications.list('A')[0].status, 'pending');
});

test('users.update changes the runtime copy only and cannot change id or tenant', () => {
  const store = freshStore();
  const u = store.users.update('manager-a2', { notification_enabled: true });
  assert.equal(u.notification_enabled, true);
  assert.equal(freshStore().users.get('manager-a2').notification_enabled, false);
  assert.throws(() => store.users.update('manager-a2', { tenant: 'B' }), /tenant/);
  assert.throws(() => store.users.update('manager-a2', { id: 'x' }), /id/);
  assert.throws(() => store.users.update('nobody', { notification_enabled: true }),
    (err) => err instanceof HttpError && err.status === 404);
});

test('two stores never share state', () => {
  const a = freshStore();
  const b = freshStore();
  a.requests.update('A', 'A-101', 1, { status: 'rejected' });
  assert.equal(b.requests.get('A', 'A-101').status, 'pending');
});

test('clock() returns an ISO-8601 UTC instant', () => {
  assert.match(freshStore().clock(), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
});
