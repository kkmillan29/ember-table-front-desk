// Closures service (ARCHITECTURE §12, WP-16). A location is closed for whole local calendar
// dates. Tenant comes from the location register and the acting identity, never the body.
import { HttpError } from '../errors.js';
import * as authz from '../authz/index.js';
import { log } from '../log/index.js';

// Body fields a caller may never supply. The API parser already refuses most of these; the
// location comes from the URL only.
const NOT_ALLOWED = Object.freeze(['id', 'tenant', 'role', 'location', 'requester', 'status', 'decided_by']);
const REASON_MAX = 200;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

// Unknown or other-tenant location → resource {} → authz answers 404 (wrong_tenant).
function authorizedLocation(store, actor, locationId, action) {
  const loc = typeof locationId === 'string' ? store.locations.get(locationId) : null;
  authz.require(actor, action, loc ? { tenant: loc.tenant, location: loc.id } : {});
  return loc;
}

// A real proleptic-Gregorian calendar date, checked without Date parsing or the host zone.
function isCalendarDate(value) {
  const m = typeof value === 'string' ? DATE_RE.exec(value) : null;
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1) return false;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
  return d <= days;
}

function validBody(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpError(400, 'invalid_body', 'body must be a JSON object');
  }
  const bad = NOT_ALLOWED.find((f) => Object.hasOwn(raw, f));
  if (bad) throw new HttpError(400, 'field_not_allowed', `field "${bad}" may not be supplied`);
  if (!isCalendarDate(raw.date)) throw new HttpError(400, 'invalid_date', 'date must be a calendar date YYYY-MM-DD');
  const { reason } = raw;
  if (reason !== undefined && reason !== null
    && (typeof reason !== 'string' || reason.length > REASON_MAX)) {
    throw new HttpError(400, 'invalid_body', `reason must be a string of at most ${REASON_MAX} characters`);
  }
  return { date: raw.date, ...(typeof reason === 'string' ? { reason } : {}) };
}

// → the closure row, with `repeated` (false when created now, true when the date was already
// closed; the existing row is returned unchanged). See handoffs/wp-16.md on the status code.
export function add(store, actor, locationId, body) {
  const loc = authorizedLocation(store, actor, locationId, 'closure.create');
  const fields = validBody(body);
  const { row, inserted } = store.atomically(() => store.closures.insertIfAbsent(loc.tenant, {
    tenant: loc.tenant,
    location: loc.id,
    ...fields,
    created_by: actor.id,
  }));
  log.info('audit', {
    actor: actor.id, action: 'closure.create', closure_id: row.id, result: inserted ? 'created' : 'repeated',
  });
  return { ...row, repeated: !inserted };
}

// → closures at the location, sorted by date (YYYY-MM-DD sorts lexically).
export function list(store, actor, locationId) {
  const loc = authorizedLocation(store, actor, locationId, 'closure.read');
  return store.closures.list(loc.tenant, { location: loc.id })
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

// The calendar date of a UTC instant in an IANA zone, via Intl with an explicit timeZone (never
// the host zone, never the UTC date).
function localDate(utcIso, zone) {
  const ms = typeof utcIso === 'string' && utcIso.endsWith('Z') ? Date.parse(utcIso) : NaN;
  if (Number.isNaN(ms)) throw new Error('invalid UTC instant');
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', calendar: 'gregory', numberingSystem: 'latn',
  }).formatToParts(ms);
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

// Called by requests.create after the local time resolves. Throws 422 location_closed when the
// location is closed on the booking's local date in location.zone; returns undefined otherwise.
export function assertOpen(store, location, resolvedTime) {
  const date = localDate(resolvedTime.utc, location.zone);
  const hit = store.closures.list(location.tenant, { location: location.id, date });
  if (hit.length > 0) {
    throw new HttpError(422, 'location_closed', `${location.id} is closed on ${date}`);
  }
  return undefined;
}
