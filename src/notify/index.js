// Notifications (ARCHITECTURE §6). Recipients come only from the user register filtered by
// the request's tenant and location; nothing here reads or writes requests in the store.
// Delivery never changes request state: failures are recorded on the outbox row only.
import { log } from '../log/index.js';
import * as transport from './transport-stub.js';

export function recipientsFor(store, request, event) {
  if (event === 'approval_needed') {
    return store.users.list()
      .filter((u) => u.role === 'manager'
        && u.tenant === request.tenant
        && Array.isArray(u.locations) && u.locations.includes(request.location))
      .map((u) => u.id)
      .sort();
  }
  if (event === 'status_update') return [request.requester];
  throw new Error(`notify: unknown event ${event}`);
}

// Fixed templates. Payloads carry only the minimum fields listed in §6.
export function render(event, request) {
  if (event === 'approval_needed') {
    const payload = {
      event, request_id: request.id, location: request.location,
      local_time: request.local_time, zone: request.zone,
    };
    const text = `Approval needed: request ${payload.request_id} at ${payload.location}, `
      + `${payload.local_time} (${payload.zone}).`;
    return { payload, text };
  }
  if (event === 'status_update') {
    const payload = { event, request_id: request.id, location: request.location, status: request.status };
    const text = `Request ${payload.request_id} at ${payload.location} is now ${payload.status}.`;
    return { payload, text };
  }
  throw new Error(`notify: unknown event ${event}`);
}

// Writes one 'pending' outbox row per recipient; does not deliver. Idempotent by key, so a
// repeated call returns the existing rows and creates nothing.
export function enqueue(store, request, event) {
  const recipients = recipientsFor(store, request, event);
  if (recipients.length === 0) {
    if (event === 'approval_needed') {
      log.warn('no_recipient', { request_id: request.id, location: request.location });
    }
    return [];
  }
  const { payload, text } = render(event, request);
  return recipients.map((recipient) => store.notifications.insertIfAbsent({
    key: `${request.id}:${event}:${recipient}`,
    tenant: request.tenant,
    request_id: request.id,
    location: request.location,
    event,
    recipient,
    payload,
    text,
    status: 'pending',
    attempts: 0,
    last_error: null,
  }).row);
}

// One delivery attempt for a pending or failed row. Changes only the notification row.
export function deliver(store, tenantId, id) {
  const row = store.notifications.get(tenantId, id);
  if (!row) return null;
  if (row.status !== 'pending' && row.status !== 'failed') return row;
  const user = store.users.get(row.recipient);
  const result = transport.send(user, {
    id: row.id, recipient: row.recipient, event: row.event, payload: row.payload, text: row.text,
  });
  return store.notifications.update(tenantId, id, {
    status: result.ok ? 'sent' : 'failed',
    attempts: row.attempts + 1,
    last_error: result.ok ? null : result.error,
  });
}

// Re-attempts that row only. Caller authorizes (notification.retry); other tenant → null.
export function retry(store, tenantId, id) {
  const row = store.notifications.get(tenantId, id);
  if (!row) return null;
  if (row.status === 'sent') return { row, delivered: false };
  const after = deliver(store, tenantId, id);
  return { row: after, delivered: after.status === 'sent' };
}

// Delivers every 'pending' row in every tenant (startup and after each commit).
// Failed rows are left for an explicit retry.
export function dispatchPending(store) {
  return store.notifications.listAll({ status: 'pending' })
    .map((row) => deliver(store, row.tenant, row.id));
}

// Demo control: runtime user copy only; the fixture file is never written.
export function setDestination(store, userId, enabled) {
  if (typeof enabled !== 'boolean') throw new Error('notify: enabled must be a boolean');
  return store.users.update(userId, { notification_enabled: enabled });
}
