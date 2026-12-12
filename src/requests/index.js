// WP-07 request service (ARCHITECTURE §4, §5). Tenant, requester and status come from the
// acting identity and the server; ids are generated here. Every state change and its outbox
// rows are written in one store.atomically step; delivery happens after commit.
import { randomUUID } from 'node:crypto';
import { HttpError } from '../errors.js';
import * as authz from '../authz/index.js';
import * as time from '../time/index.js';
import * as notify from '../notify/index.js';
import * as closures from '../closures/index.js';
import { log } from '../log/index.js';
import { assertBody, timeError, dispatchAfterCommit, loadOr404 } from './shared.js';

export { clarify } from './clarify.js';

const DECISIONS = Object.freeze({ approve: 'approved', reject: 'rejected' });

function optionalString(body, field) {
  const v = body[field];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw new HttpError(400, 'invalid_body', `${field} must be a string`);
  return v;
}

export function create(store, actor, rawBody) {
  const body = assertBody(rawBody);
  const locationId = optionalString(body, 'location');
  if (!locationId) throw new HttpError(400, 'invalid_body', 'location is required');
  const loc = locationId ? store.locations.get(locationId) : null;
  // Unknown or other-tenant location: resource without a matching tenant → authz 404.
  authz.require(actor, 'request.create', loc ? { tenant: loc.tenant, location: loc.id } : {});

  const zone = optionalString(body, 'zone');
  if (zone !== undefined && zone !== loc.zone) {
    throw new HttpError(422, 'zone_mismatch', 'zone must match the location register');
  }
  const offset = optionalString(body, 'offset');
  const note = optionalString(body, 'note');
  const localTime = body.local_time;
  const result = time.resolveLocalTime(localTime, loc.zone, offset);
  if (result.kind !== 'resolved') throw timeError(result);
  closures.assertOpen(store, loc, result);

  const record = {
    id: `R-${randomUUID()}`,
    tenant: actor.tenant,
    location: loc.id,
    requester: actor.id,
    status: 'pending',
    local_time: localTime,
    zone: loc.zone,
    offset: result.offset,
    utc: result.utc,
    time_status: 'resolved',
    decided_by: null,
    decided_at: null,
    created_at: store.clock(),
    ...(note === undefined ? {} : { note }),
  };
  const inserted = store.atomically(() => {
    const row = store.requests.insert(actor.tenant, record);
    notify.enqueue(store, row, 'approval_needed');
    return row;
  });
  log.info('audit', { actor: actor.id, action: 'request.create', request_id: inserted.id, result: 'created' });
  dispatchAfterCommit(store);
  return store.requests.get(actor.tenant, inserted.id);
}

export function get(store, actor, id) {
  const req = loadOr404(store, actor, id);
  authz.require(actor, 'request.read', req);
  return req;
}

export function list(store, actor) {
  // A role-less actor is refused loudly rather than given an empty list.
  if (authz.check(actor, 'request.read', { tenant: actor?.tenant }).reason === 'missing_role') {
    throw new HttpError(403, 'missing_role');
  }
  return store.requests.list(actor.tenant).filter((r) => authz.check(actor, 'request.read', r).allow);
}

// Order (§5): tenant-scoped load (404) → authz (403) → state (409) → time (409) → write.
export function decide(store, actor, id, decision) {
  const target = DECISIONS[decision];
  if (!Object.hasOwn(DECISIONS, decision)) throw new Error('requests: decision must be approve or reject');
  const req = loadOr404(store, actor, id);
  authz.require(actor, 'request.decide', req);

  const audit = (result) => log.info('audit', { actor: actor.id, action: `request.${decision}`, request_id: req.id, result });
  if (req.status === target) {
    audit('repeated');
    return { request: req, repeated: true };
  }
  if (req.status !== 'pending') throw new HttpError(409, 'not_pending', 'request is no longer pending');
  if (decision === 'approve' && req.time_status !== 'resolved') {
    throw new HttpError(409, 'time_unresolved', 'local time must be clarified before approval');
  }

  const updated = store.atomically(() => {
    const row = store.requests.update(actor.tenant, req.id, req.version, {
      status: target, decided_by: actor.id, decided_at: store.clock(),
    });
    notify.enqueue(store, row, 'status_update');
    return row;
  });
  audit(target);
  dispatchAfterCommit(store);
  return { request: store.requests.get(actor.tenant, updated.id), repeated: false };
}
