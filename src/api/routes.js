// Route table (ARCHITECTURE §4 HTTP surface). Each handler runs after identity has been
// resolved; it calls authz (directly or through the service) before doing anything.
import { HttpError } from '../errors.js';
import * as authz from '../authz/index.js';
import * as notify from '../notify/index.js';
import * as requests from '../requests/index.js';
import * as waitlist from '../waitlist/index.js';
import * as closures from '../closures/index.js';

function notificationRead(store, actor, query) {
  if (authz.check(actor, 'notification.read', { tenant: actor.tenant }).reason === 'missing_role') {
    throw new HttpError(403, 'missing_role');
  }
  const requestId = query.get('request');
  const filter = requestId === null ? {} : { request_id: requestId };
  const notifications = store.notifications.list(actor.tenant, filter)
    .filter((n) => authz.check(actor, 'notification.read', n).allow);
  return { status: 200, body: { notifications } };
}

function notificationRetry(store, actor, id) {
  if (authz.check(actor, 'notification.retry', { tenant: actor.tenant }).reason === 'missing_role') {
    throw new HttpError(403, 'missing_role');
  }
  const row = store.notifications.get(actor.tenant, id);
  if (!row) throw new HttpError(404, 'not_found', 'notification not found');
  authz.require(actor, 'notification.retry', row);
  const { row: notification, delivered } = notify.retry(store, actor.tenant, id);
  return { status: 200, body: { notification, delivered } };
}

function setDestination(store, actor, body) {
  authz.require(actor, 'destination.set', { tenant: actor.tenant, userId: actor.id });
  if (typeof body.enabled !== 'boolean') throw new HttpError(400, 'invalid_body', 'enabled must be a boolean');
  const user = notify.setDestination(store, actor.id, body.enabled);
  return { status: 200, body: { user_id: user.id, enabled: user.notification_enabled } };
}

const ok = (body) => ({ status: 200, body });

// [method, pattern, handler(ctx)]; ctx = {store, actor, params, query, body}.
export const ROUTES = Object.freeze([
  ['POST', /^\/requests$/, (c) => ({ status: 201, body: requests.create(c.store, c.actor, c.body) })],
  ['GET', /^\/requests$/, (c) => ok({ requests: requests.list(c.store, c.actor) })],
  ['GET', /^\/requests\/([^/]+)$/, (c) => ok(requests.get(c.store, c.actor, c.params[0]))],
  ['POST', /^\/requests\/([^/]+)\/approve$/, (c) => ok(requests.decide(c.store, c.actor, c.params[0], 'approve'))],
  ['POST', /^\/requests\/([^/]+)\/reject$/, (c) => ok(requests.decide(c.store, c.actor, c.params[0], 'reject'))],
  ['POST', /^\/requests\/([^/]+)\/clarify$/, (c) => ok(requests.clarify(c.store, c.actor, c.params[0], c.body))],
  ['GET', /^\/notifications$/, (c) => notificationRead(c.store, c.actor, c.query)],
  ['POST', /^\/notifications\/([^/]+)\/retry$/, (c) => notificationRetry(c.store, c.actor, c.params[0])],
  ['PUT', /^\/me\/notification-destination$/, (c) => setDestination(c.store, c.actor, c.body)],
  // §12 waitlist and closures. The services authorize; routes only shape the response.
  ['POST', /^\/locations\/([^/]+)\/waitlist$/,
    (c) => ({ status: 201, body: { entry: waitlist.add(c.store, c.actor, c.params[0], c.body) } })],
  ['GET', /^\/locations\/([^/]+)\/waitlist$/, (c) => ok({ waitlist: waitlist.list(c.store, c.actor, c.params[0]) })],
  ['POST', /^\/waitlist\/([^/]+)\/seated$/, (c) => ok(waitlist.mark(c.store, c.actor, c.params[0], 'seated'))],
  ['POST', /^\/waitlist\/([^/]+)\/left$/, (c) => ok(waitlist.mark(c.store, c.actor, c.params[0], 'left'))],
  ['POST', /^\/locations\/([^/]+)\/closures$/,
    (c) => ({ status: 201, body: { closure: closures.add(c.store, c.actor, c.params[0], c.body) } })],
  ['GET', /^\/locations\/([^/]+)\/closures$/, (c) => ok({ closures: closures.list(c.store, c.actor, c.params[0]) })],
]);
