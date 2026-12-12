// Closures service (ARCHITECTURE §12). wp-15-16-w0 contract stub: the closures feature
// package replaces these bodies. Signatures and response shapes are fixed by §12.
import { HttpError } from '../errors.js';

const notImplemented = () => new HttpError(501, 'not_implemented', 'closures are not implemented yet');

// → the closure row (route wraps it as {closure}).
export function add(store, actor, locationId, body) {
  throw notImplemented();
}

// → closures at the location (route wraps them as {closures}).
export function list(store, actor, locationId) {
  throw notImplemented();
}

// Called by requests.create after the local time resolves. Throws 422 location_closed when
// the location is closed on the resolved local date; returns undefined otherwise.
// No-op until the closures feature lands.
export function assertOpen(store, location, resolvedTime) {
  return undefined;
}
