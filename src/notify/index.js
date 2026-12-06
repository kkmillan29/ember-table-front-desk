// Notifications (ARCHITECTURE §6). Recipients come only from the user register filtered by
// the request's tenant and location; nothing here reads or writes requests in the store.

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

export function enqueue() {
  throw new Error('not implemented: WP-10');
}

export function deliver() {
  throw new Error('not implemented: WP-10');
}

export function retry() {
  throw new Error('not implemented: WP-10');
}

export function dispatchPending() {
  throw new Error('not implemented: WP-10');
}

export function setDestination() {
  throw new Error('not implemented: WP-10');
}
