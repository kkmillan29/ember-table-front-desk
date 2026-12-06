import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveLocalTime, formatForZone, checkZones } from '../../../src/time/index.js';

const NY = 'America/New_York';
const LON = 'Europe/London';
const KOL = 'Asia/Kolkata';

test('kolkata ordinary time', () => {
  assert.deepEqual(resolveLocalTime('2026-11-03 19:00', KOL), {
    kind: 'resolved', utc: '2026-11-03T13:30:00.000Z', offset: '+05:30',
  });
});

test('new york ordinary time uses EST not IST', () => {
  assert.deepEqual(resolveLocalTime('2026-11-03 19:00', NY), {
    kind: 'resolved', utc: '2026-11-04T00:00:00.000Z', offset: '-05:00',
  });
});

test('london ordinary time', () => {
  assert.deepEqual(resolveLocalTime('2026-11-03 19:00', LON), {
    kind: 'resolved', utc: '2026-11-03T19:00:00.000Z', offset: '+00:00',
  });
});

test('A-101 is ambiguous with both candidates', () => {
  assert.deepEqual(resolveLocalTime('2026-11-01 01:30', NY), {
    kind: 'ambiguous',
    candidates: [
      { offset: '-04:00', utc: '2026-11-01T05:30:00.000Z' },
      { offset: '-05:00', utc: '2026-11-01T06:30:00.000Z' },
    ],
  });
});

test('A-101 resolved by explicit offset', () => {
  assert.deepEqual(resolveLocalTime('2026-11-01 01:30', NY, '-05:00'), {
    kind: 'resolved', utc: '2026-11-01T06:30:00.000Z', offset: '-05:00',
  });
});

test('london autumn overlap is ambiguous', () => {
  assert.deepEqual(resolveLocalTime('2026-10-25 01:30', LON), {
    kind: 'ambiguous',
    candidates: [
      { offset: '+01:00', utc: '2026-10-25T00:30:00.000Z' },
      { offset: '+00:00', utc: '2026-10-25T01:30:00.000Z' },
    ],
  });
});

test('new york spring gap is nonexistent', () => {
  assert.deepEqual(resolveLocalTime('2026-03-08 02:30', NY), { kind: 'nonexistent' });
});

test('london spring gap is nonexistent', () => {
  assert.deepEqual(resolveLocalTime('2026-03-29 01:30', LON), { kind: 'nonexistent' });
});

test('IST offset for a new york booking is a mismatch', () => {
  assert.deepEqual(resolveLocalTime('2026-11-03 19:00', NY, '+05:30'), {
    kind: 'offset_mismatch',
    candidates: [{ offset: '-05:00', utc: '2026-11-04T00:00:00.000Z' }],
  });
});

test('no default offset', () => {
  const cases = [
    ['2026-11-03 19:00', KOL],
    ['2026-11-03 19:00', NY],
    ['2026-11-03 19:00', LON],
    ['2026-07-01 12:00', NY],
    ['2026-07-01 12:00', LON],
  ];
  for (const [lt, zone] of cases) {
    const a = resolveLocalTime(lt, zone, undefined);
    const b = resolveLocalTime(lt, zone, null);
    const c = resolveLocalTime(lt, zone);
    assert.equal(a.kind, 'resolved', `${lt} ${zone}`);
    assert.deepEqual(a, b);
    assert.deepEqual(a, c);
    if (zone !== KOL) assert.notEqual(a.offset, '+05:30', `${lt} ${zone}`);
  }
});

test('invalid inputs', () => {
  const bad = (r) => ({ kind: 'invalid', reason: r });
  assert.deepEqual(resolveLocalTime('2026-02-30 10:00', NY), bad('bad_local_time'));
  assert.deepEqual(resolveLocalTime('2026-11-03 25:00', NY), bad('bad_local_time'));
  assert.deepEqual(resolveLocalTime('tomorrow', NY), bad('bad_local_time'));
  assert.deepEqual(resolveLocalTime('2026-11-03 19:00', KOL, '+5:30'), bad('bad_offset'));
  assert.deepEqual(resolveLocalTime('2026-11-03 19:00', 'Mars/Base'), bad('unknown_zone'));
  // Non-string / missing inputs never throw.
  assert.deepEqual(resolveLocalTime(undefined, NY), bad('bad_local_time'));
  assert.deepEqual(resolveLocalTime('2026-11-03 19:00', undefined), bad('unknown_zone'));
  assert.deepEqual(resolveLocalTime('2026-11-03 19:00', NY, 530), bad('bad_offset'));
  // 'T' separator and 'Z' offset are accepted.
  assert.deepEqual(resolveLocalTime('2026-11-03T19:00', LON, 'Z'), {
    kind: 'resolved', utc: '2026-11-03T19:00:00.000Z', offset: '+00:00',
  });
});

test('host time zone does not matter', () => {
  // The suite is also run under TZ=Pacific/Chatham via `npm run test:tz`.
  // Here we assert results never reflect the host offset.
  const r = resolveLocalTime('2026-11-03 19:00', NY);
  assert.equal(r.utc, '2026-11-04T00:00:00.000Z');
});

function pad(n) { return String(n).padStart(2, '0'); }

function sweep(zone) {
  const exceptions = [];
  const start = Date.UTC(2026, 0, 1);
  const end = Date.UTC(2027, 0, 1);
  for (let t = start; t < end; t += 30 * 60 * 1000) {
    const d = new Date(t);
    const lt = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
      `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
    const r = resolveLocalTime(lt, zone);
    if (r.kind !== 'resolved') exceptions.push(`${lt} ${r.kind}`);
  }
  return exceptions;
}

test('whole-year sweep', () => {
  assert.deepEqual(sweep(NY), [
    '2026-03-08 02:00 nonexistent',
    '2026-03-08 02:30 nonexistent',
    '2026-11-01 01:00 ambiguous',
    '2026-11-01 01:30 ambiguous',
  ]);
  assert.deepEqual(sweep(LON), [
    '2026-03-29 01:00 nonexistent',
    '2026-03-29 01:30 nonexistent',
    '2026-10-25 01:00 ambiguous',
    '2026-10-25 01:30 ambiguous',
  ]);
  assert.deepEqual(sweep(KOL), []);
});

test('formatForZone', () => {
  assert.equal(
    formatForZone('2026-11-01T06:30:00.000Z', NY),
    '2026-11-01 01:30 (UTC-05:00, America/New_York)',
  );
});

test('checkZones', () => {
  assert.doesNotThrow(() => checkZones([KOL, NY, LON]));
  assert.throws(() => checkZones(['Mars/Base']), (e) => e instanceof Error && e.message.includes('Mars/Base'));
  assert.throws(() => checkZones([KOL, 'Mars/Base', 'Nowhere/X']),
    (e) => e.message.includes('Mars/Base') && e.message.includes('Nowhere/X'));
});
