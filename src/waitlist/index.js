// Waitlist service (ARCHITECTURE §12). wp-15-16-w0 contract stub: the waitlist feature
// package replaces these bodies. Signatures and response shapes are fixed by §12.
import { HttpError } from '../errors.js';

const notImplemented = () => new HttpError(501, 'not_implemented', 'waitlist is not implemented yet');

// → the created entry (route wraps it as {entry}).
export function add(store, actor, locationId, body) {
  throw notImplemented();
}

// → entries at the location in arrival (seq) order (route wraps them as {waitlist}).
export function list(store, actor, locationId) {
  throw notImplemented();
}

// status is 'seated' | 'left' → {entry} (route returns it as the body).
export function mark(store, actor, entryId, status) {
  throw notImplemented();
}
