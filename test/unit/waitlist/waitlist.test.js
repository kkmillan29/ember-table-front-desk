// WP-15 walk-in waitlist (ARCHITECTURE §12), exercised through the HTTP surface.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshApp, call } from '../../helpers.js';
import { lines } from '../../../src/log/index.js';

function addParty(app, user, location, body) {
  return call(app, user, 'POST', `/locations/${location}/waitlist`, body);
}

test('staff adds parties and lists them in arrival order', () => {
  const app = freshApp();
  const names = ['Asha', 'Bilal', 'Chen'];
  const created = names.map((name, i) => {
    const res = addParty(app, 'staff-a', 'A1', { name, party_size: i + 2 });
    assert.equal(res.status, 201);
    return res.body.entry;
  });
  const first = created[0];
  assert.match(first.id, /^W-/);
  assert.equal(first.tenant, 'A');
  assert.equal(first.location, 'A1');
  assert.equal(first.status, 'waiting');
  assert.equal(first.added_by, 'staff-a');
  assert.equal(first.party_size, 2);
  assert.equal(typeof first.arrived_at, 'string');

  const res = call(app, 'staff-a', 'GET', '/locations/A1/waitlist');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.waitlist.map((e) => e.name), names);
  assert.deepEqual(res.body.waitlist.map((e) => e.id), created.map((e) => e.id));
});

test('list shows only the requested location, including seated and left entries', () => {
  const app = freshApp();
  const a = addParty(app, 'staff-a', 'A1', { name: 'One', party_size: 2 }).body.entry;
  addParty(app, 'staff-a', 'A2', { name: 'Elsewhere', party_size: 2 });
  const b = addParty(app, 'staff-a', 'A1', { name: 'Two', party_size: 3 }).body.entry;
  call(app, 'staff-a', 'POST', `/waitlist/${a.id}/seated`);
  call(app, 'staff-a', 'POST', `/waitlist/${b.id}/left`);
  const res = call(app, 'manager-a1', 'GET', '/locations/A1/waitlist');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.waitlist.map((e) => [e.id, e.status]), [[a.id, 'seated'], [b.id, 'left']]);
});

test('a manager from another tenant gets 404', () => {
  const app = freshApp();
  const entry = addParty(app, 'staff-a', 'A1', { name: 'Dana', party_size: 4 }).body.entry;

  const read = call(app, 'manager-b', 'GET', '/locations/A1/waitlist');
  assert.equal(read.status, 404);
  assert.equal(read.body.error, 'not_found');

  const add = addParty(app, 'manager-b', 'A1', { name: 'Intruder', party_size: 2 });
  assert.equal(add.status, 404);
  assert.equal(add.body.error, 'not_found');

  for (const action of ['seated', 'left']) {
    const mark = call(app, 'manager-b', 'POST', `/waitlist/${entry.id}/${action}`);
    assert.equal(mark.status, 404);
    assert.equal(mark.body.error, 'not_found');
  }

  const after = call(app, 'staff-a', 'GET', '/locations/A1/waitlist').body.waitlist;
  assert.equal(after.length, 1);
  assert.deepEqual(after[0], entry);
});

test('unknown location is 404', () => {
  const app = freshApp();
  assert.equal(call(app, 'staff-a', 'GET', '/locations/ZZ/waitlist').status, 404);
  assert.equal(addParty(app, 'staff-a', 'ZZ', { name: 'X', party_size: 1 }).status, 404);
  assert.equal(call(app, 'staff-a', 'POST', '/waitlist/W-nope/seated').status, 404);
});

test("staff cannot use another location's waitlist", () => {
  const app = freshApp();
  const a3 = addParty(app, 'manager-a3', 'A3', { name: 'Eve', party_size: 2 }).body.entry;
  for (const res of [
    call(app, 'staff-a', 'GET', '/locations/A3/waitlist'),
    addParty(app, 'staff-a', 'A3', { name: 'Fay', party_size: 2 }),
    call(app, 'staff-a', 'POST', `/waitlist/${a3.id}/seated`),
  ]) {
    assert.equal(res.status, 403);
    assert.equal(res.body.error, 'wrong_location');
  }
  const after = call(app, 'manager-a3', 'GET', '/locations/A3/waitlist').body.waitlist;
  assert.equal(after[0].status, 'waiting');
});

test('owner can use any location of its own tenant; a role-less user cannot', () => {
  const app = freshApp({ overlay: true });
  const res = addParty(app, 'owner-a', 'A3', { name: 'Gil', party_size: 2 });
  assert.equal(res.status, 201);
  assert.equal(call(app, 'owner-a', 'POST', `/waitlist/${res.body.entry.id}/seated`).status, 200);
  assert.equal(call(app, 'owner-a', 'GET', '/locations/B1/waitlist').status, 404);
  const norole = addParty(app, 'norole-a', 'A1', { name: 'Hal', party_size: 2 });
  assert.equal(norole.status, 403);
  assert.equal(norole.body.error, 'missing_role');
});

test('seated then left is refused, seated twice is repeated', () => {
  const app = freshApp();
  const entry = addParty(app, 'staff-a', 'A1', { name: 'Ivo', party_size: 2 }).body.entry;

  const seated = call(app, 'staff-a', 'POST', `/waitlist/${entry.id}/seated`);
  assert.equal(seated.status, 200);
  assert.equal(seated.body.repeated, false);
  assert.equal(seated.body.entry.status, 'seated');
  assert.equal(typeof seated.body.entry.seated_at, 'string');

  const again = call(app, 'manager-a1', 'POST', `/waitlist/${entry.id}/seated`);
  assert.equal(again.status, 200);
  assert.equal(again.body.repeated, true);
  assert.deepEqual(again.body.entry, seated.body.entry);

  const left = call(app, 'staff-a', 'POST', `/waitlist/${entry.id}/left`);
  assert.equal(left.status, 409);
  assert.equal(left.body.error, 'not_waiting');

  const now = call(app, 'staff-a', 'GET', '/locations/A1/waitlist').body.waitlist[0];
  assert.deepEqual(now, seated.body.entry);
  assert.equal(now.left_at, undefined);
});

test('left then seated is refused', () => {
  const app = freshApp();
  const entry = addParty(app, 'staff-a', 'A1', { name: 'Jo', party_size: 2 }).body.entry;
  const left = call(app, 'staff-a', 'POST', `/waitlist/${entry.id}/left`);
  assert.equal(left.status, 200);
  assert.equal(left.body.entry.status, 'left');
  assert.equal(typeof left.body.entry.left_at, 'string');
  assert.equal(call(app, 'staff-a', 'POST', `/waitlist/${entry.id}/seated`).status, 409);
});

test('invalid name / party size / tenant field -> 400', () => {
  const app = freshApp();
  const cases = [
    [{ party_size: 2 }, 'invalid_body'],
    [{ name: '   ', party_size: 2 }, 'invalid_body'],
    [{ name: 42, party_size: 2 }, 'invalid_body'],
    [{ name: 'x'.repeat(81), party_size: 2 }, 'invalid_body'],
    [{ name: 'Kim' }, 'invalid_body'],
    [{ name: 'Kim', party_size: 0 }, 'invalid_body'],
    [{ name: 'Kim', party_size: 21 }, 'invalid_body'],
    [{ name: 'Kim', party_size: 2.5 }, 'invalid_body'],
    [{ name: 'Kim', party_size: '2' }, 'invalid_body'],
    [{ name: 'Kim', party_size: 2, tenant: 'B' }, 'field_not_allowed'],
    [{ name: 'Kim', party_size: 2, requester: 'x' }, 'field_not_allowed'],
    [{ name: 'Kim', party_size: 2, status: 'seated' }, 'field_not_allowed'],
    [{ name: 'Kim', party_size: 2, id: 'W-1' }, 'field_not_allowed'],
    [{ name: 'Kim', party_size: 2, role: 'owner' }, 'field_not_allowed'],
    [{ name: 'Kim', party_size: 2, location: 'A2' }, 'field_not_allowed'],
  ];
  for (const [body, code] of cases) {
    const res = addParty(app, 'staff-a', 'A1', body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error, code, JSON.stringify(body));
  }
  assert.equal(call(app, 'staff-a', 'GET', '/locations/A1/waitlist').body.waitlist.length, 0);

  const ok = addParty(app, 'staff-a', 'A1', { name: `  ${'y'.repeat(80)}  `, party_size: 20 });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.entry.name, 'y'.repeat(80));
});

test('guest name never appears in log lines', () => {
  const app = freshApp();
  const name = 'Zyxwvut Guestname';
  const start = lines.length;
  const entry = addParty(app, 'staff-a', 'A1', { name, party_size: 2 }).body.entry;
  call(app, 'staff-a', 'GET', '/locations/A1/waitlist');
  call(app, 'staff-a', 'POST', `/waitlist/${entry.id}/seated`);
  call(app, 'staff-a', 'POST', `/waitlist/${entry.id}/seated`);
  call(app, 'staff-a', 'POST', `/waitlist/${entry.id}/left`);
  addParty(app, 'staff-a', 'A1', { name, party_size: 99 });
  const out = lines.slice(start);
  const audit = out.map((l) => JSON.parse(l)).filter((l) => l.event === 'audit');
  assert.ok(audit.some((l) => l.action === 'waitlist.add' && l.entry_id === entry.id));
  assert.ok(audit.some((l) => l.action === 'waitlist.update' && l.entry_id === entry.id));
  for (const line of out) assert.ok(!line.includes('Zyxwvut'), line);
});
