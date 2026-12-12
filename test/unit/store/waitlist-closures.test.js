// wp-15-16-w0: store contract for the waitlist and closures repos (ARCHITECTURE §12).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpError } from '../../../src/errors.js';
import { freshStore } from '../../helpers.js';

const entry = (over = {}) => ({ location: 'A1', party_size: 2, status: 'waiting', ...over });
const closure = (over = {}) => ({ location: 'A1', date: '2026-12-24', ...over });
const conflict = (err) => err instanceof HttpError && err.status === 409 && err.code === 'conflict';

// --- waitlist -----------------------------------------------------------------

test('waitlist.insert assigns tenant, an id, version 1 and an increasing seq', () => {
  const store = freshStore();
  const a = store.waitlist.insert('A', entry());
  const b = store.waitlist.insert('A', entry({ location: 'A2' }));
  const c = store.waitlist.insert('B', entry({ location: 'B1' }));
  assert.equal(a.tenant, 'A');
  assert.equal(a.version, 1);
  assert.equal(typeof a.id, 'string');
  assert.ok(a.seq < b.seq && b.seq < c.seq, `seq ${a.seq} ${b.seq} ${c.seq}`);
  assert.notEqual(a.id, b.id);
});

test('waitlist.insert ignores a caller-supplied seq or version', () => {
  const store = freshStore();
  const first = store.waitlist.insert('A', entry());
  const forged = store.waitlist.insert('A', entry({ seq: -1, version: 99 }));
  assert.ok(forged.seq > first.seq);
  assert.equal(forged.version, 1);
});

test('waitlist.insert refuses another tenant, a missing location and a duplicate id', () => {
  const store = freshStore();
  assert.throws(() => store.waitlist.insert('A', entry({ tenant: 'B' })), /tenant/);
  assert.throws(() => store.waitlist.insert('A', entry({ location: undefined })), /location/);
  store.waitlist.insert('A', entry({ id: 'W-x' }));
  assert.throws(() => store.waitlist.insert('A', entry({ id: 'W-x' })), conflict);
});

test('waitlist.list returns entries in arrival (seq) order and filters', () => {
  const store = freshStore();
  const ids = ['A2', 'A1', 'A2', 'A1'].map((location) => store.waitlist.insert('A', entry({ location })).id);
  store.waitlist.update('A', ids[0], 1, { status: 'seated' });
  assert.deepEqual(store.waitlist.list('A').map((e) => e.id), ids);
  assert.deepEqual(store.waitlist.list('A', { location: 'A2' }).map((e) => e.id), [ids[0], ids[2]]);
  assert.deepEqual(store.waitlist.list('A', { location: 'A2', status: 'waiting' }).map((e) => e.id), [ids[2]]);
});

test('waitlist is tenant-isolated: another tenant sees null, empty lists and 404 on update', () => {
  const store = freshStore();
  const a = store.waitlist.insert('A', entry());
  assert.equal(store.waitlist.get('B', a.id), null);
  assert.deepEqual(store.waitlist.list('B'), []);
  assert.deepEqual(store.waitlist.list('B', { location: 'A1' }), []);
  assert.throws(() => store.waitlist.update('B', a.id, 1, { status: 'seated' }),
    (err) => err instanceof HttpError && err.status === 404);
  assert.equal(store.waitlist.get('A', a.id).status, 'waiting');
});

test('waitlist.update bumps version; a stale version is 409 conflict and changes nothing', () => {
  const store = freshStore();
  const a = store.waitlist.insert('A', entry());
  const next = store.waitlist.update('A', a.id, 1, { status: 'seated' });
  assert.equal(next.version, 2);
  assert.equal(next.seq, a.seq);
  assert.throws(() => store.waitlist.update('A', a.id, 1, { status: 'left' }), conflict);
  assert.equal(store.waitlist.get('A', a.id).status, 'seated');
  assert.equal(store.waitlist.get('A', a.id).version, 2);
});

test('waitlist.update cannot change id, tenant, location, seq or version', () => {
  const store = freshStore();
  const a = store.waitlist.insert('A', entry());
  for (const field of ['id', 'tenant', 'location', 'seq', 'version']) {
    assert.throws(() => store.waitlist.update('A', a.id, 1, { [field]: 'x' }), new RegExp(field));
  }
  assert.deepEqual(store.waitlist.get('A', a.id), a);
});

test('waitlist values are copies', () => {
  const store = freshStore();
  const a = store.waitlist.insert('A', entry());
  a.status = 'seated';
  store.waitlist.list('A')[0].status = 'left';
  assert.equal(store.waitlist.get('A', a.id).status, 'waiting');
});

// --- closures -----------------------------------------------------------------

test('closures.insertIfAbsent: duplicate location+date returns inserted:false and the first row', () => {
  const store = freshStore();
  const first = store.closures.insertIfAbsent('A', closure({ reason: 'holiday' }));
  assert.equal(first.inserted, true);
  assert.equal(first.row.tenant, 'A');
  assert.equal(typeof first.row.id, 'string');
  const second = store.closures.insertIfAbsent('A', closure({ reason: 'other' }));
  assert.equal(second.inserted, false);
  assert.deepEqual(second.row, first.row);
  assert.equal(store.closures.list('A').length, 1);
  assert.equal(store.closures.insertIfAbsent('A', closure({ date: '2026-12-25' })).inserted, true);
});

test('closures are tenant-isolated', () => {
  const store = freshStore();
  store.closures.insertIfAbsent('A', closure());
  assert.deepEqual(store.closures.list('B'), []);
  assert.deepEqual(store.closures.list('B', { location: 'A1' }), []);
  assert.throws(() => store.closures.insertIfAbsent('A', closure({ tenant: 'B' })), /tenant/);
  // The same location+date under another tenant never returns or reveals tenant A's row.
  const b = store.closures.insertIfAbsent('B', closure());
  assert.equal(b.inserted, true);
  assert.equal(b.row.tenant, 'B');
  assert.equal(store.closures.list('A').length, 1);
});

test('closures.list filters by field', () => {
  const store = freshStore();
  store.closures.insertIfAbsent('A', closure());
  store.closures.insertIfAbsent('A', closure({ location: 'A2' }));
  assert.deepEqual(store.closures.list('A', { location: 'A2' }).map((c) => c.location), ['A2']);
  assert.deepEqual(store.closures.list('A', { location: 'A1', date: '2026-12-24' }).length, 1);
});

test('closures.insertIfAbsent requires location and date', () => {
  const store = freshStore();
  assert.throws(() => store.closures.insertIfAbsent('A', closure({ location: undefined })), /location/);
  assert.throws(() => store.closures.insertIfAbsent('A', closure({ date: '' })), /date/);
});

// --- tenantId first, and atomically ------------------------------------------

test('every waitlist and closures function takes tenantId first and rejects a missing one', () => {
  const store = freshStore();
  for (const [repoName, repo] of Object.entries({ waitlist: store.waitlist, closures: store.closures })) {
    for (const [fnName, fn] of Object.entries(repo)) {
      const src = fn.toString();
      const firstParam = src.slice(src.indexOf('(') + 1).split(/[,)]/)[0].trim();
      assert.equal(firstParam, 'tenantId', `${repoName}.${fnName}`);
      assert.throws(() => fn(undefined, entry(), 1, {}), /tenantId/, `${repoName}.${fnName}`);
    }
  }
});

test('atomically restores waitlist, closures and the seq counter when fn throws', () => {
  const store = freshStore();
  const before = store.waitlist.insert('A', entry());
  assert.throws(() => store.atomically((s) => {
    s.waitlist.insert('A', entry());
    s.waitlist.update('A', before.id, 1, { status: 'seated' });
    s.closures.insertIfAbsent('A', closure());
    throw new Error('boom');
  }), /boom/);
  assert.deepEqual(store.waitlist.list('A'), [before]);
  assert.deepEqual(store.closures.list('A'), []);
  const after = store.waitlist.insert('A', entry());
  assert.ok(after.seq > before.seq);
});

test('closure keys cannot collide through ":" in location or date', () => {
  const store = freshStore();
  const a = store.closures.insertIfAbsent('A', { location: 'A1:2026', date: '12-25' });
  const b = store.closures.insertIfAbsent('A', { location: 'A1', date: '2026:12-25' });
  assert.equal(a.inserted, true);
  assert.equal(b.inserted, true);
  assert.equal(store.closures.list('A').length, 2);
  // The same crafted pair from another tenant is its own row, not an error or tenant A's row.
  const c = store.closures.insertIfAbsent('B', { location: 'A1:2026', date: '12-25' });
  assert.equal(c.inserted, true);
  assert.equal(c.row.tenant, 'B');
  assert.deepEqual(store.closures.list('A').map((r) => r.id).sort(), [a.row.id, b.row.id].sort());
});

test('closures.insertIfAbsent sets created_at itself; the row cannot supply it', () => {
  const store = freshStore();
  const { row } = store.closures.insertIfAbsent('A', closure({ created_at: '1999-01-01T00:00:00.000Z' }));
  assert.notEqual(row.created_at, '1999-01-01T00:00:00.000Z');
  assert.ok(!Number.isNaN(Date.parse(row.created_at)));
});
