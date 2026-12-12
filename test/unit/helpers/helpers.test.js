import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSeed, loadOverlay, freshStore } from '../../helpers.js';

test('loadSeed and loadOverlay return fresh deep copies', () => {
  const a = loadSeed();
  a.requests[0].status = 'approved';
  assert.equal(loadSeed().requests[0].status, 'pending');
  const o = loadOverlay();
  const before = o.users.length;
  o.users.push({ id: 'x' });
  assert.equal(loadOverlay().users.length, before);
});

test('freshStore returns independent stores; overlay only when asked', () => {
  const a = freshStore();
  a.requests.update('A', 'A-101', 1, { status: 'rejected' });
  assert.equal(freshStore().requests.get('A', 'A-101').status, 'pending');
  assert.equal(freshStore().users.get('norole-a'), null);
  assert.equal(freshStore({ overlay: true }).users.get('norole-a').id, 'norole-a');
  const custom = freshStore({ overlay: { users: [{ id: 'temp-a', tenant: 'A', role: 'staff', locations: ['A1'] }] } });
  assert.equal(custom.users.get('temp-a').role, 'staff');
});
