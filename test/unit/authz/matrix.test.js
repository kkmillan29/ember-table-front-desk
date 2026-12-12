// WP-05 acceptance tests: table-driven permission matrix (ARCHITECTURE §3.3, brief-03).
// The expected table is built once from SPEC, a literal transcription of §3.3, and is
// independent of src/authz. Set PRINT_MATRIX=1 to print the generated table as Markdown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check, require as authorize } from '../../../src/authz/index.js';
import { resolveActor } from '../../../src/identity/index.js';
import { HttpError } from '../../../src/errors.js';
import { freshStore } from '../../helpers.js';

const store = freshStore({ overlay: true });
const USERS = store.users.list().map((u) => u.id); // every seed user + norole-a + owner-a
const actorOf = (id) => resolveActor({ 'x-demo-user': id }, store);
const LOCATIONS = { A1: 'A', A2: 'A', A3: 'A', B1: 'B' };
const OTHER = 'someone-else';

// §3.3 per role. 'loc' = resource.location ∈ actor.locations else wrong_location;
// 'own:<field>' = resource[field] === actor.id else not_owner; 'deny:<reason>'.
// 'tenant' = any location of the actor's own tenant (owner, §12); a resource with no
// location is still wrong_location. A role missing from a row is role_not_allowed.
// notification.read for managers is location-only (§3.3; user decision, see handoff).
const SPEC = {
  'request.create': { staff: 'loc', manager: 'loc' },
  'request.read': { staff: 'own:requester', manager: 'loc' },
  'request.clarify': { staff: 'own:requester', manager: 'loc' },
  'request.decide': { staff: 'deny:role_not_allowed', manager: 'loc' },
  'notification.read': { staff: 'own:recipient', manager: 'loc' },
  'notification.retry': { staff: 'deny:role_not_allowed', manager: 'loc' },
  'destination.set': { staff: 'own:userId', manager: 'own:userId' },
  'overview.read': {
    staff: 'deny:needs_clarification', manager: 'deny:needs_clarification', owner: 'deny:needs_clarification',
  },
  // §12 waitlist and closures.
  'waitlist.add': { staff: 'loc', manager: 'loc', owner: 'tenant' },
  'waitlist.read': { staff: 'loc', manager: 'loc', owner: 'tenant' },
  'waitlist.update': { staff: 'loc', manager: 'loc', owner: 'tenant' },
  'closure.create': { staff: 'deny:role_not_allowed', manager: 'loc', owner: 'tenant' },
  'closure.read': { staff: 'loc', manager: 'loc', owner: 'tenant' },
};
const ACTIONS = [...Object.keys(SPEC), 'request.delete'];

function expected(actor, action, res) {
  if (actor.role === null) return 'missing_role';
  if (!SPEC[action]) return 'unknown_action';
  if (res.tenant !== actor.tenant) return 'wrong_tenant';
  const rule = SPEC[action][actor.role];
  if (!rule) return 'role_not_allowed';
  const [kind, arg] = rule.split(':');
  if (kind === 'deny') return arg;
  if (kind === 'tenant') return typeof res.location === 'string' && res.location !== '' ? 'allow' : 'wrong_location';
  if (kind === 'loc') return actor.locations.includes(res.location) ? 'allow' : 'wrong_location';
  return res[arg] === actor.id ? 'allow' : 'not_owner';
}

// Resources at every location, owned by staff-a, by someone else, and by the actor itself.
function resourcesFor(actorId, action) {
  const owners = [...new Set(['staff-a', OTHER, actorId])];
  const out = [];
  for (const [location, tenant] of Object.entries(LOCATIONS)) {
    switch (action) {
      case 'request.create':
      case 'notification.retry':
      case 'waitlist.add':
      case 'waitlist.read':
      case 'waitlist.update':
      case 'closure.create':
      case 'closure.read':
        out.push({ tenant, location });
        break;
      case 'notification.read':
        for (const recipient of owners) out.push({ tenant, location, recipient });
        break;
      case 'destination.set':
        for (const userId of owners) out.push({ tenant, userId });
        break;
      case 'overview.read':
        out.push({ tenant });
        break;
      default: // request.* and the unknown action
        for (const requester of owners) out.push({ id: `${tenant}-9${location}`, tenant, location, requester });
    }
  }
  // destination.set / overview.read have no location: keep one row per distinct resource.
  const seen = new Set();
  return out.filter((r) => !seen.has(JSON.stringify(r)) && seen.add(JSON.stringify(r)));
}

const ROWS = [];
for (const userId of USERS) {
  const actor = actorOf(userId);
  for (const action of ACTIONS) {
    for (const resource of resourcesFor(userId, action)) {
      ROWS.push({ userId, actor, action, resource, want: expected(actor, action, resource) });
    }
  }
}

const show = (r) => {
  const { tenant, location, requester, recipient, userId } = r;
  return Object.entries({ tenant, location, requester, recipient, userId })
    .filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}`).join(' ');
};

test('matrix: check matches §3.3 for every user, action and location', () => {
  assert.ok(USERS.includes('norole-a') && USERS.includes('owner-a') && USERS.length === 7, `users: ${USERS}`);
  for (const row of ROWS) {
    const got = check(row.actor, row.action, row.resource);
    const gotOutcome = got.allow ? 'allow' : got.reason;
    const msg = `row: ${row.userId} | ${row.action} | ${show(row.resource)} → want ${row.want}, got ${JSON.stringify(got)}`;
    assert.equal(gotOutcome, row.want, msg);
    assert.equal(typeof got.reason, 'string', msg);
    assert.equal(got.allow, row.want === 'allow', msg);
  }
});

test('matrix: require throws 404 for wrong_tenant, 403 with the reason otherwise', () => {
  for (const row of ROWS) {
    const msg = `row: ${row.userId} | ${row.action} | ${show(row.resource)} → want ${row.want}`;
    if (row.want === 'allow') {
      assert.equal(authorize(row.actor, row.action, row.resource), undefined, msg);
      continue;
    }
    const [status, code] = row.want === 'wrong_tenant' ? [404, 'not_found'] : [403, row.want];
    assert.throws(() => authorize(row.actor, row.action, row.resource),
      (e) => e instanceof HttpError && e.status === status && e.code === code, msg);
  }
});

if (process.env.PRINT_MATRIX) {
  const lines = ['| user | action | resource | outcome |', '|---|---|---|---|'];
  for (const r of ROWS) lines.push(`| ${r.userId} | \`${r.action}\` | ${show(r.resource)} | ${r.want} |`);
  console.log(`MATRIX_BEGIN\n${lines.join('\n')}\nMATRIX_END\nrows=${ROWS.length}`);
}

// ---- Named acceptance cases (literal expectations, not derived from SPEC) ----

const req = (location, requester = 'staff-a', tenant = LOCATIONS[location]) =>
  ({ id: `${tenant}-1`, tenant, location, requester });
const denied = (status, code) => (e) => e instanceof HttpError && e.status === status && e.code === code;

test('staff cannot approve', () => {
  const a = actorOf('staff-a');
  assert.deepEqual(check(a, 'request.decide', req('A1')), { allow: false, reason: 'role_not_allowed' });
  assert.throws(() => authorize(a, 'request.decide', req('A1')), denied(403, 'role_not_allowed'));
});

test('manager cannot approve another location', () => {
  const a = actorOf('manager-a3');
  assert.deepEqual(check(a, 'request.decide', req('A1')), { allow: false, reason: 'wrong_location' });
  assert.throws(() => authorize(a, 'request.decide', req('A1')), denied(403, 'wrong_location'));
});

test('manager approves own location', () => {
  const a = actorOf('manager-a1');
  assert.equal(check(a, 'request.decide', req('A1')).allow, true);
  assert.equal(authorize(a, 'request.decide', req('A1')), undefined);
});

test('other tenant is not found', () => {
  const a = actorOf('manager-b');
  const resources = [
    req('A1'), req('A2', 'manager-b'), req('A3'),
    { tenant: 'A', location: 'A1' },
    { tenant: 'A', location: 'A1', recipient: 'manager-b' },
    { tenant: 'A', userId: 'manager-b' },
    { tenant: 'A' },
  ];
  for (const action of ACTIONS.filter((x) => x !== 'request.delete')) {
    for (const r of resources) {
      assert.throws(() => authorize(a, action, r), denied(404, 'not_found'), `${action} ${JSON.stringify(r)}`);
    }
  }
});

test('missing role denies everything', () => {
  const a = actorOf('norole-a');
  assert.equal(a.role, null);
  for (const action of ACTIONS) {
    for (const r of [req('A1', 'norole-a'), { tenant: 'A', location: 'A1', recipient: 'norole-a' },
      { tenant: 'A', userId: 'norole-a' }, { tenant: 'A' }]) {
      assert.deepEqual(check(a, action, r), { allow: false, reason: 'missing_role' }, `${action}`);
      assert.throws(() => authorize(a, action, r), denied(403, 'missing_role'), `${action}`);
    }
  }
});

test('staff reads only own requests', () => {
  const a = actorOf('staff-a');
  assert.deepEqual(check(a, 'request.read', req('A1', 'manager-a1')), { allow: false, reason: 'not_owner' });
  assert.throws(() => authorize(a, 'request.read', req('A1', 'manager-a1')), denied(403, 'not_owner'));
  assert.equal(check(a, 'request.read', req('A1')).allow, true);
});

test('overview is denied pending client answer', () => {
  for (const id of USERS) {
    const a = actorOf(id);
    const want = a.role === null ? 'missing_role' : 'needs_clarification';
    for (const tenant of ['A', 'B']) {
      const r = check(a, 'overview.read', { tenant });
      assert.equal(r.allow, false, `${id} ${tenant}`);
      if (tenant === a.tenant) assert.equal(r.reason, want, `${id}`);
    }
  }
});

test('unknown action is denied', () => {
  for (const id of ['staff-a', 'manager-a1']) {
    const a = actorOf(id);
    for (const action of ['request.delete', 'toString', '__proto__', 'constructor', '', undefined]) {
      assert.deepEqual(check(a, action, req('A1')), { allow: false, reason: 'unknown_action' }, String(action));
      assert.throws(() => authorize(a, action, req('A1')), denied(403, 'unknown_action'), String(action));
    }
  }
});

test('resource tenant is what counts, not ids', () => {
  const a = actorOf('manager-a1');
  const r = { id: 'A-1', tenant: 'B', location: 'A1', requester: 'staff-a' };
  assert.deepEqual(check(a, 'request.read', r), { allow: false, reason: 'wrong_tenant' });
  assert.throws(() => authorize(a, 'request.decide', r), denied(404, 'not_found'));
});

test('a resource without a tenant or location is denied', () => {
  const a = actorOf('manager-a1');
  assert.throws(() => authorize(a, 'request.decide', { location: 'A1' }), denied(404, 'not_found'));
  assert.throws(() => authorize(a, 'request.decide', null), denied(404, 'not_found'));
  assert.throws(() => authorize(a, 'request.decide', { tenant: 'A' }), denied(403, 'wrong_location'));
  assert.throws(() => authorize(actorOf('staff-a'), 'request.read', { tenant: 'A', location: 'A1' }),
    denied(403, 'not_owner'));
});

test('a missing or forged actor is denied', () => {
  assert.equal(check(null, 'request.read', req('A1')).reason, 'missing_role');
  assert.equal(check(undefined, 'request.read', req('A1')).reason, 'missing_role');
  const forged = { id: 'x', tenant: 'A', role: 'admin', locations: ['A1'] };
  assert.equal(check(forged, 'request.decide', req('A1')).reason, 'missing_role');
});

// ---- wp-15-16-w0: owner role, waitlist and closures (§12) ----

const at = (location, tenant = LOCATIONS[location]) => ({ tenant, location });
const WAITLIST_CLOSURE = ['waitlist.add', 'waitlist.read', 'waitlist.update', 'closure.create', 'closure.read'];

test('owner is tenant-wide for waitlist and closures, even at a location not in its list', () => {
  const owner = actorOf('owner-a');
  assert.equal(owner.role, 'owner');
  const narrow = { id: 'owner-x', tenant: 'A', role: 'owner', locations: [] };
  for (const action of WAITLIST_CLOSURE) {
    for (const loc of ['A1', 'A2', 'A3']) {
      assert.equal(authorize(owner, action, at(loc)), undefined, `${action} ${loc}`);
      assert.equal(check(narrow, action, at(loc)).allow, true, `${action} ${loc}`);
    }
  }
});

test('owner of tenant A gets 404 at a tenant B location', () => {
  const owner = actorOf('owner-a');
  for (const action of WAITLIST_CLOSURE) {
    assert.throws(() => authorize(owner, action, at('B1')), denied(404, 'not_found'), action);
  }
});

test('owner still needs a location on the resource (default deny)', () => {
  const owner = actorOf('owner-a');
  for (const action of WAITLIST_CLOSURE) {
    assert.deepEqual(check(owner, action, { tenant: 'A' }), { allow: false, reason: 'wrong_location' }, action);
    assert.deepEqual(check(owner, action, { tenant: 'A', location: '' }), { allow: false, reason: 'wrong_location' }, action);
  }
});

test('owner gets nothing outside §12 that it was not given', () => {
  const owner = actorOf('owner-a');
  for (const action of ['request.create', 'request.read', 'request.clarify', 'request.decide',
    'notification.read', 'notification.retry']) {
    assert.deepEqual(check(owner, action, req('A1', 'owner-a')), { allow: false, reason: 'role_not_allowed' }, action);
  }
  assert.equal(check(owner, 'overview.read', { tenant: 'A' }).reason, 'needs_clarification');
});

test('staff may use the waitlist and read closures at own locations but never create a closure', () => {
  const a = actorOf('staff-a');
  for (const action of ['waitlist.add', 'waitlist.read', 'waitlist.update', 'closure.read']) {
    assert.equal(check(a, action, at('A1')).allow, true, action);
    assert.deepEqual(check(a, action, at('A3')), { allow: false, reason: 'wrong_location' }, action);
  }
  assert.throws(() => authorize(a, 'closure.create', at('A1')), denied(403, 'role_not_allowed'));
});

test('manager creates closures only at own locations', () => {
  assert.equal(authorize(actorOf('manager-a1'), 'closure.create', at('A1')), undefined);
  assert.throws(() => authorize(actorOf('manager-a1'), 'closure.create', at('A2')), denied(403, 'wrong_location'));
  assert.throws(() => authorize(actorOf('manager-b'), 'closure.create', at('A1')), denied(404, 'not_found'));
});
