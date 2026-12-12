// WP-15 walk-in waitlist service (ARCHITECTURE §12). Tenant, status, id and added_by come
// from the acting identity and the server; the body carries only {name, party_size}.
// Guest names are never logged: audit lines carry ids, the action and the result only.
import { randomUUID } from 'node:crypto';
import { HttpError } from '../errors.js';
import * as authz from '../authz/index.js';
import { log } from '../log/index.js';

const ALLOWED_FIELDS = Object.freeze(['name', 'party_size']);
const MARK_STATUSES = Object.freeze(['seated', 'left']);
const MAX_NAME = 80;
const MIN_PARTY = 1;
const MAX_PARTY = 20;

// Unknown or other-tenant location: an empty resource makes authz answer 404.
function authorizeAtLocation(store, actor, action, locationId) {
  const loc = typeof locationId === 'string' && locationId !== '' ? store.locations.get(locationId) : null;
  authz.require(actor, action, loc ? { tenant: loc.tenant, location: loc.id } : {});
  return loc;
}

function parseBody(body) {
  if (body === undefined || body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'invalid_body', 'request body must be a JSON object with name and party_size');
  }
  const extra = Object.keys(body).find((k) => !ALLOWED_FIELDS.includes(k));
  if (extra !== undefined) {
    throw new HttpError(400, 'field_not_allowed', `field "${extra}" may not be supplied`);
  }
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name === '' || name.length > MAX_NAME) {
    throw new HttpError(400, 'invalid_body', `name must be a non-empty string of at most ${MAX_NAME} characters`);
  }
  const size = body.party_size;
  if (!Number.isInteger(size) || size < MIN_PARTY || size > MAX_PARTY) {
    throw new HttpError(400, 'invalid_body', `party_size must be an integer from ${MIN_PARTY} to ${MAX_PARTY}`);
  }
  return { name, party_size: size };
}

function audit(actor, action, entryId, result) {
  log.info('audit', { actor: actor.id, action, entry_id: entryId, result });
}

// → the created entry (route wraps it as {entry}).
export function add(store, actor, locationId, body) {
  const loc = authorizeAtLocation(store, actor, 'waitlist.add', locationId);
  const { name, party_size } = parseBody(body);
  const entry = store.waitlist.insert(actor.tenant, {
    id: `W-${randomUUID()}`,
    tenant: actor.tenant,
    location: loc.id,
    name,
    party_size,
    status: 'waiting',
    arrived_at: store.clock(),
    added_by: actor.id,
  });
  audit(actor, 'waitlist.add', entry.id, 'created');
  return entry;
}

// → entries at the location in arrival (seq) order, every status (route wraps them as {waitlist}).
export function list(store, actor, locationId) {
  const loc = authorizeAtLocation(store, actor, 'waitlist.read', locationId);
  return store.waitlist.list(actor.tenant, { location: loc.id });
}

// status is 'seated' | 'left' → {entry, repeated} (route returns it as the body).
export function mark(store, actor, entryId, status) {
  if (!MARK_STATUSES.includes(status)) throw new Error(`waitlist.mark: unsupported status ${status}`);
  const entry = typeof entryId === 'string' && entryId !== '' ? store.waitlist.get(actor.tenant, entryId) : null;
  if (!entry) throw new HttpError(404, 'not_found', 'waitlist entry not found');
  authz.require(actor, 'waitlist.update', { tenant: entry.tenant, location: entry.location });

  if (entry.status === status) {
    audit(actor, 'waitlist.update', entry.id, 'repeated');
    return { entry, repeated: true };
  }
  if (entry.status !== 'waiting') {
    throw new HttpError(409, 'not_waiting', `entry is already ${entry.status}`);
  }
  const updated = store.waitlist.update(actor.tenant, entry.id, entry.version, {
    status,
    [`${status}_at`]: store.clock(),
  });
  audit(actor, 'waitlist.update', updated.id, status);
  return { entry: updated, repeated: false };
}
