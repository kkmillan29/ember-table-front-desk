// WP-05 authorization policy (ARCHITECTURE §3.2, §3.3). Pure and default-deny.
// Order, first failure wins: missing_role → unknown_action → wrong_tenant → role → location/owner.
// A role with no entry in an action's row is role_not_allowed (default deny).
// The tenant check compares resource.tenant only; ids and prefixes are never parsed.
import { HttpError } from '../errors.js';

const ROLES = Object.freeze(['staff', 'manager', 'owner']);

const atOwnLocation = (actor, res) => (actor.locations.includes(res.location) ? null : 'wrong_location');
const ownedVia = (field) => (actor, res) => (res[field] === actor.id ? null : 'not_owner');
// Owner (§12): any location of its own tenant. The tenant itself was already checked against
// resource.tenant; the resource must still name a location.
const anyTenantLocation = (actor, res) =>
  (typeof res.location === 'string' && res.location !== '' ? null : 'wrong_location');
const deny = (reason) => () => reason;

// action → role → rule(actor, resource) returning null (allow) or a denial reason.
// Null prototypes so names like 'toString' or '__proto__' are unknown actions.
const table = (rows) => Object.freeze(Object.assign(Object.create(null), rows));
const RULES = table({
  'request.create': table({ staff: atOwnLocation, manager: atOwnLocation }),
  'request.read': table({ staff: ownedVia('requester'), manager: atOwnLocation }),
  'request.clarify': table({ staff: ownedVia('requester'), manager: atOwnLocation }),
  'request.decide': table({ staff: deny('role_not_allowed'), manager: atOwnLocation }),
  // §3.3: managers read rows for requests at their own locations only (not "or recipient").
  'notification.read': table({ staff: ownedVia('recipient'), manager: atOwnLocation }),
  'notification.retry': table({ staff: deny('role_not_allowed'), manager: atOwnLocation }),
  'destination.set': table({ staff: ownedVia('userId'), manager: ownedVia('userId') }),
  // Denied to everyone until the client says who should have it (DECISIONS.md).
  'overview.read': table({
    staff: deny('needs_clarification'), manager: deny('needs_clarification'), owner: deny('needs_clarification'),
  }),
  // §12 waitlist and closures.
  'waitlist.add': table({ staff: atOwnLocation, manager: atOwnLocation, owner: anyTenantLocation }),
  'waitlist.read': table({ staff: atOwnLocation, manager: atOwnLocation, owner: anyTenantLocation }),
  'waitlist.update': table({ staff: atOwnLocation, manager: atOwnLocation, owner: anyTenantLocation }),
  'closure.create': table({ staff: deny('role_not_allowed'), manager: atOwnLocation, owner: anyTenantLocation }),
  'closure.read': table({ staff: atOwnLocation, manager: atOwnLocation, owner: anyTenantLocation }),
});

const no = (reason) => ({ allow: false, reason });

export function check(actor, action, resource) {
  if (!actor || !ROLES.includes(actor.role) || !Array.isArray(actor.locations)) return no('missing_role');
  if (typeof action !== 'string' || !RULES[action]) return no('unknown_action');
  const res = resource ?? {};
  if (typeof actor.tenant !== 'string' || res.tenant !== actor.tenant) return no('wrong_tenant');
  const rule = RULES[action][actor.role];
  if (!rule) return no('role_not_allowed');
  const reason = rule(actor, res);
  return reason ? no(reason) : { allow: true, reason: 'allowed' };
}

export function require(actor, action, resource) {
  const { allow, reason } = check(actor, action, resource);
  if (allow) return undefined;
  if (reason === 'wrong_tenant') throw new HttpError(404, 'not_found');
  throw new HttpError(403, reason);
}
