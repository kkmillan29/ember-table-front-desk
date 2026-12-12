// WP-16 acceptance: location closure dates (ARCHITECTURE §12), through the HTTP app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshApp, call } from '../../helpers.js';

const boot = () => freshApp({ overlay: true });
const close = (app, user, loc, body) => call(app, user, 'POST', `/locations/${loc}/closures`, body);
const book = (app, user, location, local_time) => call(app, user, 'POST', '/requests', { location, local_time });

test('a booking on a closed date is refused with location_closed', async () => {
  const app = boot();
  const c = await close(app, 'manager-a3', 'A3', { date: '2026-12-25' });
  assert.equal(c.status, 201);
  // manager-a3 may book at A3 (owner has no request rights, staff-a is not at A3).
  const r = await book(app, 'manager-a3', 'A3', '2026-12-25 19:00');
  assert.equal(r.status, 422);
  assert.equal(r.body.error, 'location_closed');
});

test("the date is read in the location's own zone", async () => {
  const app = boot();
  assert.equal((await close(app, 'manager-a1', 'A1', { date: '2026-12-25' })).status, 201);
  // 2026-12-25 00:30 at A1 (Asia/Kolkata, +05:30) is 2026-12-24T19:00Z: UTC date is the 24th.
  const early = await book(app, 'manager-a1', 'A1', '2026-12-25 00:30');
  assert.equal(early.status, 422);
  assert.equal(early.body.error, 'location_closed');
  // 2026-12-24 23:30 at A1 is 2026-12-24T18:00Z: local date the 24th, open.
  const late = await book(app, 'manager-a1', 'A1', '2026-12-24 23:30');
  assert.equal(late.status, 201);
  assert.equal(late.body.utc, '2026-12-24T18:00:00.000Z');
});

test("the date is read in the location's own zone when the UTC date is the next day (A2)", async () => {
  const app = boot();
  assert.equal((await close(app, 'manager-a2', 'A2', { date: '2026-12-24' })).status, 201);
  // 2026-12-24 23:30 at A2 (America/New_York, -05:00) is 2026-12-25T04:30Z.
  const r = await book(app, 'manager-a2', 'A2', '2026-12-24 23:30');
  assert.equal(r.status, 422);
  assert.equal(r.body.error, 'location_closed');
});

test('the day before and after stay open', async () => {
  const app = boot();
  await close(app, 'manager-a1', 'A1', { date: '2026-12-25' });
  assert.equal((await book(app, 'manager-a1', 'A1', '2026-12-24 12:00')).status, 201);
  assert.equal((await book(app, 'manager-a1', 'A1', '2026-12-26 00:00')).status, 201);
  assert.equal((await book(app, 'manager-a1', 'A1', '2026-12-25 23:59')).status, 422);
});

test('a closure at one location does not close another', async () => {
  const app = boot();
  await close(app, 'manager-a1', 'A1', { date: '2026-12-25' });
  assert.equal((await book(app, 'staff-a', 'A2', '2026-12-25 12:00')).status, 201);
});

test('staff cannot add a closure', async () => {
  const r = await close(boot(), 'staff-a', 'A1', { date: '2026-12-25' });
  assert.equal(r.status, 403);
});

test('manager of another location cannot', async () => {
  const r = await close(boot(), 'manager-a3', 'A1', { date: '2026-12-25' });
  assert.equal(r.status, 403);
});

test('manager-b gets 404', async () => {
  const app = boot();
  assert.equal((await close(app, 'manager-b', 'A1', { date: '2026-12-25' })).status, 404);
  assert.equal((await call(app, 'manager-b', 'GET', '/locations/A1/closures')).status, 404);
  assert.equal((await close(app, 'manager-a1', 'NOPE', { date: '2026-12-25' })).status, 404);
});

test('owner can close any location of its own tenant', async () => {
  const app = boot();
  for (const loc of ['A1', 'A2', 'A3']) {
    const r = await close(app, 'owner-a', loc, { date: '2026-12-31', reason: 'New year' });
    assert.equal(r.status, 201);
    assert.equal(r.body.closure.location, loc);
    assert.equal(r.body.closure.tenant, 'A');
    assert.equal(r.body.closure.date, '2026-12-31');
    assert.equal(r.body.closure.reason, 'New year');
  }
  assert.equal((await close(app, 'owner-a', 'B1', { date: '2026-12-31' })).status, 404);
});

test('invalid date -> 400', async () => {
  const app = boot();
  for (const date of ['2026-02-30', '2026-13-01', '2026-2-3', '20261225', '2026-12-25T00:00', '', 12, null, undefined]) {
    const r = await close(app, 'manager-a1', 'A1', { date });
    assert.equal(r.status, 400, `date ${JSON.stringify(date)}`);
    assert.equal(r.body.error, 'invalid_date', `date ${JSON.stringify(date)}`);
  }
  assert.equal((await close(app, 'manager-a1', 'A1', { date: '2028-02-29' })).status, 201);
});

test('reason must be a string of at most 200 characters', async () => {
  const app = boot();
  assert.equal((await close(app, 'manager-a1', 'A1', { date: '2026-12-25', reason: 'x'.repeat(201) })).status, 400);
  assert.equal((await close(app, 'manager-a1', 'A1', { date: '2026-12-25', reason: 5 })).status, 400);
  assert.equal((await close(app, 'manager-a1', 'A1', { date: '2026-12-25', reason: 'x'.repeat(200) })).status, 201);
});

for (const field of ['tenant', 'id', 'role', 'location']) {
  test(`body ${field} is rejected with 400 field_not_allowed`, async () => {
    const r = await close(boot(), 'manager-a1', 'A1', { date: '2026-12-25', [field]: 'A2' });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'field_not_allowed');
  });
}

test('same date twice -> repeated', async () => {
  const app = boot();
  const first = await close(app, 'manager-a1', 'A1', { date: '2026-12-25' });
  const second = await close(app, 'owner-a', 'A1', { date: '2026-12-25', reason: 'other' });
  assert.equal(first.status, 201);
  assert.equal(first.body.closure.repeated, false);
  assert.equal(second.body.closure.repeated, true);
  assert.equal(second.body.closure.id, first.body.closure.id);
  assert.equal(second.body.closure.reason, undefined);
  const list = await call(app, 'manager-a1', 'GET', '/locations/A1/closures');
  assert.equal(list.body.closures.length, 1);
});

test('list returns the location closures sorted by date; staff at the location may read', async () => {
  const app = boot();
  for (const date of ['2026-12-31', '2026-12-25', '2027-01-01']) await close(app, 'manager-a1', 'A1', { date });
  await close(app, 'manager-a2', 'A2', { date: '2026-12-26' });
  const r = await call(app, 'staff-a', 'GET', '/locations/A1/closures');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.closures.map((c) => c.date), ['2026-12-25', '2026-12-31', '2027-01-01']);
  assert.ok(r.body.closures.every((c) => c.location === 'A1'));
  assert.equal((await call(app, 'manager-a3', 'GET', '/locations/A1/closures')).status, 403);
});
