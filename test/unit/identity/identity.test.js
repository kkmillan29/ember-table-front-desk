// WP-04 acceptance tests: the acting identity comes only from x-demo-user and the store record.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveActor } from '../../../src/identity/index.js';
import { HttpError } from '../../../src/errors.js';
import { freshStore } from '../../helpers.js';

const is401 = (err) => err instanceof HttpError && err.status === 401 && err.code === 'unauthenticated';

test('no header is 401', () => {
  const store = freshStore();
  assert.throws(() => resolveActor({}, store), is401);
  assert.throws(() => resolveActor({ 'x-demo-user': '' }, store), is401);
  assert.throws(() => resolveActor(undefined, store), is401);
  assert.throws(() => resolveActor({ 'x-demo-user': ['staff-a'] }, store), is401);
});

test('unknown user is 401', () => {
  const store = freshStore();
  assert.throws(() => resolveActor({ 'x-demo-user': 'nobody' }, store), is401);
  // The overlay user does not exist unless the overlay is loaded.
  assert.throws(() => resolveActor({ 'x-demo-user': 'norole-a' }, store), is401);
});

test('actor comes from the store record', () => {
  const actor = resolveActor({ 'x-demo-user': 'staff-a' }, freshStore());
  assert.deepEqual(actor, { id: 'staff-a', tenant: 'A', role: 'staff', locations: ['A1', 'A2'] });
  assert.ok(Object.isFrozen(actor));
  assert.ok(Object.isFrozen(actor.locations));
});

test('other headers cannot change tenant or role', () => {
  const actor = resolveActor({
    'x-demo-user': 'staff-a',
    'x-tenant': 'B',
    'x-role': 'manager',
    'x-locations': 'B1',
    tenant: 'B',
    role: 'manager',
  }, freshStore());
  assert.deepEqual(actor, { id: 'staff-a', tenant: 'A', role: 'staff', locations: ['A1', 'A2'] });
});

test('user without a role gets role null', () => {
  const actor = resolveActor({ 'x-demo-user': 'norole-a' }, freshStore({ overlay: true }));
  assert.deepEqual(actor, { id: 'norole-a', tenant: 'A', role: null, locations: ['A1'] });
  // An unknown role is treated the same as a missing one.
  const odd = resolveActor({ 'x-demo-user': 'odd-a' },
    freshStore({ overlay: { users: [{ id: 'odd-a', tenant: 'A', role: 'admin', locations: ['A1'] }] } }));
  assert.equal(odd.role, null);
});

test('resolveActor returns a copy the caller cannot use to change the store', () => {
  const store = freshStore();
  const actor = resolveActor({ 'x-demo-user': 'staff-a' }, store);
  assert.throws(() => { actor.locations.push('A3'); }, TypeError);
  assert.deepEqual(store.users.get('staff-a').locations, ['A1', 'A2']);
});

test('owner is an accepted role; locations still come from the store record', () => {
  const store = freshStore({ overlay: { users: [{ id: 'own-a', tenant: 'A', role: 'owner', locations: ['A1', 'A2', 'A3'] }] } });
  const actor = resolveActor({ 'x-demo-user': 'own-a', 'x-role': 'manager', tenant: 'B' }, store);
  assert.deepEqual(actor, { id: 'own-a', tenant: 'A', role: 'owner', locations: ['A1', 'A2', 'A3'] });
  // Case matters: only the exact role names are accepted.
  const odd = resolveActor({ 'x-demo-user': 'odd-a' },
    freshStore({ overlay: { users: [{ id: 'odd-a', tenant: 'A', role: 'Owner', locations: ['A1'] }] } }));
  assert.equal(odd.role, null);
});
