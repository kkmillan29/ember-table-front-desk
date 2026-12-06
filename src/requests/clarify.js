// WP-08 clarify flow (ARCHITECTURE §5, §7): the caller picks one of the valid offsets for a
// request whose local time was ambiguous. The location register is the only zone source.
import { HttpError } from '../errors.js';
import * as authz from '../authz/index.js';
import * as time from '../time/index.js';
import * as notify from '../notify/index.js';
import { log } from '../log/index.js';
import { assertBody, timeError, dispatchAfterCommit, loadOr404 } from './shared.js';

export function clarify(store, actor, id, rawBody) {
  const body = assertBody(rawBody);
  const req = loadOr404(store, actor, id);
  authz.require(actor, 'request.clarify', req);

  const { offset } = body;
  if (typeof offset !== 'string' || offset === '') {
    throw new HttpError(400, 'invalid_body', 'offset is required');
  }
  if (req.time_status === 'resolved') {
    if (offset === req.offset) return req;
    throw new HttpError(409, 'already_resolved', 'request time is already resolved with another offset');
  }
  if (req.status !== 'pending') throw new HttpError(409, 'not_pending', 'request is no longer pending');

  const loc = store.locations.get(req.location);
  const result = loc ? time.resolveLocalTime(req.local_time, loc.zone, offset)
    : { kind: 'invalid', reason: 'unknown_zone' };
  if (result.kind !== 'resolved') throw timeError(result);

  const updated = store.atomically(() => {
    const row = store.requests.update(actor.tenant, req.id, req.version, {
      zone: loc.zone, offset: result.offset, utc: result.utc, time_status: 'resolved',
    });
    notify.enqueue(store, row, 'approval_needed');
    return row;
  });
  log.info('audit', { actor: actor.id, action: 'request.clarify', request_id: req.id, result: 'resolved' });
  dispatchAfterCommit(store);
  return store.requests.get(actor.tenant, updated.id);
}
