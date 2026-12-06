import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { log, lines } from '../../../src/log/index.js';
import { Secret } from '../../../src/config/index.js';

const VALUE = 'plain-test-value-91c2';

beforeEach(() => {
  lines.length = 0;
});

const last = () => JSON.parse(lines.at(-1));

test('fields named api_key, token, password are logged as [redacted]', () => {
  log.info('login', { api_key: VALUE, token: VALUE, password: VALUE, user: 'staff-a' });
  const entry = last();
  assert.equal(entry.api_key, '[redacted]');
  assert.equal(entry.token, '[redacted]');
  assert.equal(entry.password, '[redacted]');
  assert.equal(entry.user, 'staff-a');
  assert.ok(!lines.join('\n').includes(VALUE));
});

test('redaction matches key/token/secret/password/authorization case-insensitively, at any depth', () => {
  log.warn('nested', {
    API_KEY: VALUE,
    Authorization: VALUE,
    clientSecret: VALUE,
    refreshToken: VALUE,
    inner: { deeper: { passwordHash: VALUE }, list: [{ key: VALUE }] },
  });
  assert.ok(!lines.join('\n').includes(VALUE));
  const entry = last();
  assert.equal(entry.inner.deeper.passwordHash, '[redacted]');
  assert.equal(entry.inner.list[0].key, '[redacted]');
});

test('a Secret value is logged as [redacted] whatever its field name', () => {
  log.error('boot', { harmless_name: new Secret(VALUE), nested: { s: new Secret(VALUE) } });
  const entry = last();
  assert.equal(entry.harmless_name, '[redacted]');
  assert.equal(entry.nested.s, '[redacted]');
  assert.ok(!lines.join('\n').includes(VALUE));
});

test('request bodies and notification payloads are never logged', () => {
  log.info('request.received', { body: { note: VALUE }, payload: { text: VALUE } });
  const entry = last();
  assert.equal(entry.body, '[omitted]');
  assert.equal(entry.payload, '[omitted]');
  assert.ok(!lines.join('\n').includes(VALUE));
});

test('output is one JSON object per line with level and event', () => {
  log.info('a', { n: 1 });
  log.warn('b', { text: 'line1\nline2' });
  log.error('c');
  assert.equal(lines.length, 3);
  const parsed = lines.map((l) => {
    assert.ok(!l.includes('\n'), 'a log line must not contain a newline');
    const obj = JSON.parse(l);
    assert.equal(typeof obj, 'object');
    assert.ok(!Array.isArray(obj));
    return obj;
  });
  assert.deepEqual(parsed.map((p) => [p.level, p.event]), [['info', 'a'], ['warn', 'b'], ['error', 'c']]);
  assert.equal(parsed[1].text, 'line1\nline2');
  assert.match(parsed[0].at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
});

test('fields cannot overwrite level, event or at', () => {
  log.info('real', { level: 'error', event: 'fake', at: 'never' });
  const entry = last();
  assert.equal(entry.level, 'info');
  assert.equal(entry.event, 'real');
  assert.notEqual(entry.at, 'never');
});

test('circular fields do not crash the logger', () => {
  const a = { name: 'x' };
  a.self = a;
  log.info('cycle', { a });
  assert.equal(last().a.self, '[circular]');
});

test('a toJSON method on a logged object cannot rewrite the line or bypass redaction', () => {
  log.info('tojson', { toJSON() { return VALUE; }, n: { toJSON() { return VALUE; }, token: VALUE } });
  const entry = last();
  assert.equal(entry.event, 'tojson');
  assert.equal(entry.level, 'info');
  assert.equal(entry.n.token, '[redacted]');
  assert.ok(!lines.join('\n').includes(VALUE));
});

test('logging does not mutate the caller fields', () => {
  const fields = { token: VALUE, inner: { password: VALUE } };
  log.info('immutable', fields);
  assert.equal(fields.token, VALUE);
  assert.equal(fields.inner.password, VALUE);
});
