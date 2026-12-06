// WP-12 secret-leak guard. The marker is read from the seed at runtime and never written
// into this file. The full flow runs through createApp and through the real HTTP server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSeed, call } from '../../helpers.js';
import { createApp, startServer } from '../../../src/api/index.js';
import { lines } from '../../../src/log/index.js';
import { sent } from '../../../src/notify/transport-stub.js';

const MARKER = loadSeed().config.API_KEY;
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SCAN = join(ROOT, 'scripts/secret-scan.sh');

function fullFlow(app) {
  const out = [];
  const c = (...a) => { const r = call(app, ...a); out.push(r); return r; };
  const id = c('staff-a', 'POST', '/requests', { location: 'A2', local_time: '2026-11-20 19:00', note: 'x' }).body.id;
  c('staff-a', 'POST', '/requests', { location: 'A2', local_time: '2026-11-01 01:30' });
  c('staff-a', 'POST', '/requests', { location: 'A1', local_time: '2026-11-20 19:00', tenant: 'B' });
  c('staff-a', 'POST', '/requests', '{bad json');
  c(null, 'GET', '/requests');
  c('manager-b', 'GET', `/requests/${id}`);
  c('staff-a', 'POST', '/requests/A-101/clarify', { offset: '-05:00' });
  c('manager-a2', 'POST', '/requests/A-101/approve');
  c('manager-a2', 'POST', `/requests/${id}/approve`);
  c('manager-a2', 'POST', `/requests/${id}/approve`);
  const rows = c('manager-a2', 'GET', `/notifications?request=${id}`).body.notifications;
  c('manager-a2', 'PUT', '/me/notification-destination', { enabled: true });
  for (const r of rows) c('manager-a2', 'POST', `/notifications/${r.id}/retry`);
  c('staff-a', 'GET', '/requests');
  c('staff-a', 'GET', '/nope');
  return out;
}

const assertNoMarker = (what, value) =>
  assert.ok(!JSON.stringify(value).includes(MARKER), `marker found in ${what}`);

test('marker is a non-empty string read from the seed', () => {
  assert.equal(typeof MARKER, 'string');
  assert.ok(MARKER.length > 8);
});

for (const [label, env] of [['seed default', {}], ['env API_KEY', { API_KEY: MARKER }]]) {
  test(`full flow (${label}): marker absent from every log line, response and notification row`, () => {
    const app = createApp(loadSeed(), env);
    const responses = fullFlow(app);
    assert.ok(responses.length > 10);
    assert.ok(lines.length > 0);
    lines.forEach((l, i) => assertNoMarker(`log line ${i}`, l));
    responses.forEach((r, i) => assertNoMarker(`response ${i}`, r));
    const rows = app.store.notifications.listAll();
    assert.ok(rows.length > 0);
    rows.forEach((r) => assertNoMarker(`notification ${r.id}`, r));
    assertNoMarker('transport sent log', sent);
    assertNoMarker('requests', [...app.store.requests.list('A'), ...app.store.requests.list('B')]);
  });
}

test('marker absent from raw HTTP responses of the real server', async () => {
  const server = startServer(createApp(loadSeed(), { API_KEY: MARKER }), 0);
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const [method, path, body] of [['POST', '/requests', '{"location":"A1","local_time":"2026-11-20 19:00"}'],
      ['POST', '/requests', '{nope'], ['GET', '/requests', undefined], ['GET', '/config', undefined]]) {
      const res = await fetch(base + path, { method, headers: { 'x-demo-user': 'staff-a' }, body });
      assert.ok(!(await res.text()).includes(MARKER));
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

const scan = (files) => {
  try {
    execFileSync('bash', [SCAN, '--files', ...files], { cwd: ROOT, stdio: 'pipe' });
    return 0;
  } catch (err) {
    return err.status;
  }
};

test('secret-scan fails on a planted fake key and on the marker outside fixtures/', () => {
  const dir = mkdtempSync(join(tmpdir(), 'scan-'));
  try {
    const fakeKey = join(dir, 'leak.js');
    writeFileSync(fakeKey, `const k = '${'AKIA'}${'ABCDEFGHIJKLMNOP'}';\n`);
    const generic = join(dir, 'conf.js');
    writeFileSync(generic, `const api_key = "${'s3cr3tv4lue'}${'123456'}";\n`);
    const marker = join(dir, 'm.txt');
    writeFileSync(marker, `copied ${MARKER}\n`);
    const clean = join(dir, 'ok.js');
    writeFileSync(clean, 'export const x = 1;\n');
    assert.equal(scan([fakeKey]), 1);
    assert.equal(scan([generic]), 1);
    assert.equal(scan([marker]), 1);
    assert.equal(scan([clean]), 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('secret-scan flags unquoted env-style secrets, .env files and unreadable files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'scan-'));
  try {
    const env = join(dir, 'settings.sh');
    writeFileSync(env, `export SERVICE_API_KEY=${'abcdefghij'}${'klmnop1234'}\n`);
    const dotenv = join(dir, '.env');
    writeFileSync(dotenv, 'X=1\n');
    const ref = join(dir, 'ok.sh');
    writeFileSync(ref, 'API_KEY=$FROM_VAULT\nAPI_KEY=\n');
    assert.equal(scan([env]), 1);
    assert.equal(scan([dotenv]), 1);
    assert.equal(scan([join(dir, 'missing.js')]), 1);
    assert.equal(scan([ref]), 0);
    assert.equal(scan(['.env.example']), 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A scratch git repo with its own copy of the script and seed, to exercise staged mode.
function scratchRepo(seed) {
  const dir = mkdtempSync(join(tmpdir(), 'scanrepo-'));
  const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe' });
  git('init', '-q');
  execFileSync('mkdir', ['-p', join(dir, 'scripts'), join(dir, 'fixtures/solution-architect')]);
  execFileSync('cp', [SCAN, join(dir, 'scripts/secret-scan.sh')]);
  writeFileSync(join(dir, 'fixtures/solution-architect/seed.json'), JSON.stringify(seed));
  const run = () => {
    try {
      execFileSync('bash', ['scripts/secret-scan.sh'], { cwd: dir, stdio: 'pipe' });
      return 0;
    } catch (err) {
      return err.status;
    }
  };
  return { dir, git, run };
}

test('staged mode scans files with non-ASCII names', () => {
  const { dir, git, run } = scratchRepo(loadSeed());
  try {
    writeFileSync(join(dir, 'é.js'), `const k = '${'AKIA'}${'ABCDEFGHIJKLMNOP'}';\n`);
    git('add', 'é.js');
    assert.equal(run(), 1);
    git('rm', '-q', '--cached', 'é.js');
    writeFileSync(join(dir, 'ü.txt'), `${MARKER}\n`);
    git('add', 'ü.txt', 'fixtures');
    assert.equal(run(), 1);
    git('rm', '-q', '--cached', 'ü.txt');
    assert.equal(run(), 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('secret-scan refuses to pass when the seed marker cannot be read', () => {
  const seed = loadSeed();
  delete seed.config.API_KEY;
  const { dir, run } = scratchRepo(seed);
  try {
    assert.equal(run(), 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('secret-scan allows the marker under fixtures/ and passes on src/, scripts/ and this package\'s tests', () => {
  assert.equal(scan(['fixtures/solution-architect/seed.json']), 0);
  // test/unit/notify/ (WP-09/10) currently holds literal copies of the marker; reported in
  // handoffs/wp-07-12.md, outside this package's write scope, so not scanned here.
  const dirs = ['src', 'scripts', 'test/helpers.js', 'test/unit/requests', 'test/unit/api', 'test/unit/secrets'];
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', ...dirs],
    { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  assert.ok(files.includes('src/api/index.js'));
  assert.equal(scan(files), 0);
});
