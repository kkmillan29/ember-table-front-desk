// WP-00 contract: each module's index.js exports exactly the names in ARCHITECTURE §4.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CONTRACT = {
  'src/errors.js': ['HttpError'],
  'src/config/index.js': ['Secret', 'loadConfig'],
  'src/log/index.js': ['lines', 'log'],
  'src/store/index.js': ['createStore'],
  'src/identity/index.js': ['resolveActor'],
  'src/authz/index.js': ['check', 'require'],
  'src/time/index.js': ['checkZones', 'formatForZone', 'resolveLocalTime'],
  'src/requests/index.js': ['clarify', 'create', 'decide', 'get', 'list'],
  'src/notify/index.js': ['deliver', 'dispatchPending', 'enqueue', 'recipientsFor', 'render', 'retry', 'setDestination'],
  'src/api/index.js': ['createApp', 'startServer'],
  'src/waitlist/index.js': ['add', 'list', 'mark'],
  'src/closures/index.js': ['add', 'assertOpen', 'list'],
};

for (const [path, names] of Object.entries(CONTRACT)) {
  test(`${path} exports exactly ${names.join(', ')}`, async () => {
    const mod = await import(new URL(`../../${path}`, import.meta.url));
    assert.deepEqual(Object.keys(mod).sort(), [...names].sort());
  });
}

test('log exposes info, warn and error', async () => {
  const { log } = await import('../../src/log/index.js');
  assert.deepEqual(Object.keys(log).sort(), ['error', 'info', 'warn']);
});

test('store instance exposes exactly the §4 repositories and functions', async () => {
  const { freshStore } = await import('../helpers.js');
  const store = freshStore();
  const shape = Object.fromEntries(Object.entries(store).map(([k, v]) =>
    [k, typeof v === 'function' ? 'fn' : Object.keys(v).sort()]));
  assert.deepEqual(shape, {
    requests: ['get', 'insert', 'list', 'update'],
    notifications: ['get', 'insertIfAbsent', 'list', 'listAll', 'update'],
    waitlist: ['get', 'insert', 'list', 'update'],
    closures: ['insertIfAbsent', 'list'],
    users: ['get', 'list', 'update'],
    locations: ['get'],
    clock: 'fn',
    atomically: 'fn',
  });
});
