// Internal helpers shared by create/decide (index.js) and clarify (clarify.js). Not exported
// from index.js, so the §4 contract is unchanged.
import { HttpError } from '../errors.js';
import { log } from '../log/index.js';
import * as notify from '../notify/index.js';

// Identity, tenant and state fields come from the acting identity and the server only.
export const FORBIDDEN_FIELDS = Object.freeze(['id', 'tenant', 'requester', 'status', 'decided_by', 'role']);

export function assertBody(body) {
  if (body === undefined || body === null) return {};
  if (typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'invalid_body', 'request body must be a JSON object');
  }
  const bad = FORBIDDEN_FIELDS.find((f) => Object.hasOwn(body, f));
  if (bad) throw new HttpError(400, 'field_not_allowed', `field "${bad}" may not be supplied`);
  return body;
}

// Maps a non-resolved time.resolveLocalTime result to the caller-visible 422.
export function timeError(result) {
  if (result.kind === 'ambiguous') {
    const err = new HttpError(422, 'ambiguous_local_time',
      'local time is ambiguous in this zone; resubmit with one of the candidate offsets');
    err.candidates = result.candidates.map(({ offset, utc }) => ({ offset, utc }));
    return err;
  }
  if (result.kind === 'nonexistent') {
    return new HttpError(422, 'nonexistent_local_time', 'local time does not exist in this zone');
  }
  if (result.kind === 'offset_mismatch') {
    return new HttpError(422, 'offset_mismatch', 'offset is not valid for this local time and zone');
  }
  return new HttpError(422, 'invalid_time', `invalid time input (${result.reason})`);
}

// Delivery after commit. A delivery problem never changes request state or the response.
export function dispatchAfterCommit(store) {
  try {
    notify.dispatchPending(store);
  } catch (err) {
    log.error('dispatch_failed', { error: { name: err?.name, message: 'dispatch error' } });
  }
}

export function loadOr404(store, actor, id) {
  const req = typeof id === 'string' && id !== '' ? store.requests.get(actor.tenant, id) : null;
  if (!req) throw new HttpError(404, 'not_found', 'request not found');
  return req;
}
