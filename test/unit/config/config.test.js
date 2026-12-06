import { test } from 'node:test';
import assert from 'node:assert/strict';
import util from 'node:util';
import { readFileSync } from 'node:fs';
import { loadConfig, Secret } from '../../../src/config/index.js';

// The seed's config block is read at runtime; its marker value is never copied into this file.
const seedConfig = JSON.parse(
  readFileSync(new URL('../../../fixtures/solution-architect/seed.json', import.meta.url), 'utf8'),
).config;
const seedKey = seedConfig.API_KEY;
const ENV_KEY = 'env-supplied-test-value-7f3a';

test('Secret hides its value from String, JSON and util.inspect', () => {
  const s = new Secret(ENV_KEY);
  assert.equal(String(s), '[redacted]');
  assert.equal(`${s}`, '[redacted]');
  assert.equal(JSON.stringify({ s }), '{"s":"[redacted]"}');
  assert.ok(!util.inspect(s).includes(ENV_KEY));
  assert.ok(!util.inspect({ s }, { depth: 5, showHidden: true }).includes(ENV_KEY));
  assert.equal(s.reveal(), ENV_KEY);
});

test('String(secret), JSON.stringify(cfg), util.inspect(cfg) never contain the seed value', () => {
  const cfg = loadConfig({}, seedConfig);
  assert.ok(cfg.apiKey instanceof Secret);
  assert.ok(!String(cfg.apiKey).includes(seedKey));
  assert.ok(!JSON.stringify(cfg).includes(seedKey));
  assert.ok(!util.inspect(cfg, { depth: 10, showHidden: true }).includes(seedKey));
});

test('String(secret), JSON.stringify(cfg), util.inspect(cfg) never contain an env value', () => {
  const cfg = loadConfig({ API_KEY: ENV_KEY, NOTIFICATION_MODE: 'local_stub' }, seedConfig);
  assert.ok(!String(cfg.apiKey).includes(ENV_KEY));
  assert.ok(!JSON.stringify(cfg).includes(ENV_KEY));
  assert.ok(!util.inspect(cfg, { depth: 10, showHidden: true }).includes(ENV_KEY));
});

test('NOTIFICATION_MODE other than local_stub throws', () => {
  for (const mode of ['sms', 'email', 'LOCAL_STUB', ' local_stub', 'live']) {
    assert.throws(() => loadConfig({ NOTIFICATION_MODE: mode }, seedConfig), /NOTIFICATION_MODE/);
  }
});

test('missing notification mode in both env and seed throws (fail closed)', () => {
  assert.throws(() => loadConfig({}, {}), /NOTIFICATION_MODE/);
  assert.throws(() => loadConfig({}, undefined), /NOTIFICATION_MODE/);
});

test('a non-local_stub seed default also throws', () => {
  assert.throws(() => loadConfig({}, { notification_mode: 'sms' }), /NOTIFICATION_MODE/);
});

test('the mode error message never contains a secret value', () => {
  try {
    loadConfig({ NOTIFICATION_MODE: 'sms', API_KEY: ENV_KEY }, seedConfig);
    assert.fail('expected throw');
  } catch (err) {
    assert.ok(!err.message.includes(ENV_KEY));
    assert.ok(!err.message.includes(seedKey));
  }
});

test('env overrides seed default', () => {
  const cfg = loadConfig({ API_KEY: ENV_KEY, NOTIFICATION_MODE: 'local_stub' }, seedConfig);
  assert.equal(cfg.apiKey.reveal(), ENV_KEY);
  assert.equal(cfg.notificationMode, 'local_stub');
});

test('seed default is used when env does not set a value', () => {
  const cfg = loadConfig({}, seedConfig);
  assert.equal(cfg.apiKey.reveal(), seedKey);
  assert.equal(cfg.notificationMode, 'local_stub');
});

test('an empty env value (as in .env.example) counts as unset', () => {
  const cfg = loadConfig({ API_KEY: '', NOTIFICATION_MODE: '' }, seedConfig);
  assert.equal(cfg.apiKey.reveal(), seedKey);
  assert.equal(cfg.notificationMode, 'local_stub');
});

test('no API key anywhere gives apiKey null', () => {
  const cfg = loadConfig({ NOTIFICATION_MODE: 'local_stub' }, {});
  assert.equal(cfg.apiKey, null);
});

test('config is frozen', () => {
  const cfg = loadConfig({}, seedConfig);
  assert.ok(Object.isFrozen(cfg));
  assert.throws(() => { 'use strict'; cfg.notificationMode = 'sms'; }, TypeError);
});

test('loadConfig does not mutate its inputs', () => {
  const env = { API_KEY: ENV_KEY };
  const seed = { ...seedConfig };
  loadConfig(env, seed);
  assert.deepEqual(env, { API_KEY: ENV_KEY });
  assert.deepEqual(seed, seedConfig);
});
