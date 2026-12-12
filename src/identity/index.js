// WP-04 identity stub (ARCHITECTURE §3.1). Demo only: NOT real authentication.
// The acting user is named by the x-demo-user header and everything else (tenant, role,
// locations) comes from the store record. No body, query or other header is consulted.
import { HttpError } from '../errors.js';

const ROLES = Object.freeze(['staff', 'manager', 'owner']);

const unauthenticated = () => new HttpError(401, 'unauthenticated');

export function resolveActor(headers, store) {
  const id = headers?.['x-demo-user'];
  if (typeof id !== 'string' || id === '') throw unauthenticated();

  const user = store.users.get(id);
  // Fail closed on a record that cannot be scoped to a tenant.
  if (!user || typeof user.tenant !== 'string' || user.tenant === '') throw unauthenticated();

  const locations = Array.isArray(user.locations)
    ? user.locations.filter((l) => typeof l === 'string')
    : [];
  return Object.freeze({
    id: user.id,
    tenant: user.tenant,
    role: ROLES.includes(user.role) ? user.role : null,
    locations: Object.freeze(locations),
  });
}
