// WP-06: time resolution. Uses only Intl.DateTimeFormat with an explicit timeZone,
// so results never depend on the host time zone. There is no default zone or offset.

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/;
const OFFSET_RE = /^([+-])(\d{2}):(\d{2})$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const formatters = new Map();

function formattersFor(zone) {
  if (typeof zone !== 'string' || zone === '') return null;
  if (formatters.has(zone)) return formatters.get(zone);
  let pair;
  try {
    pair = {
      local: new Intl.DateTimeFormat('en-US', {
        timeZone: zone, hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
      }),
      offset: new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' }),
    };
  } catch {
    return null;
  }
  formatters.set(zone, pair);
  return pair;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function localString(fmt, ms) {
  const p = Object.fromEntries(fmt.local.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

// Offset of `zone` at instant `ms`, in minutes east of UTC.
function offsetMinutes(fmt, ms) {
  const name = fmt.offset.formatToParts(new Date(ms)).find((x) => x.type === 'timeZoneName').value;
  const m = /^GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(name);
  if (!m) throw new Error('unexpected offset format');
  if (!m[1]) return 0;
  const mins = Number(m[2]) * 60 + Number(m[3] || 0);
  return m[1] === '-' ? -mins : mins;
}

function formatOffset(mins) {
  const sign = mins < 0 ? '-' : '+';
  const a = Math.abs(mins);
  return `${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

function parseLocal(localTime) {
  if (typeof localTime !== 'string') return null;
  const m = LOCAL_RE.exec(localTime);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || h > 23 || mi > 59 || d < 1) return null;
  const naive = Date.UTC(y, mo - 1, d, h, mi);
  const back = new Date(naive);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return { naive, text: `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` };
}

// Returns undefined when not supplied, null when malformed, else '+HH:MM'.
function parseOffset(offset) {
  if (offset === undefined || offset === null) return undefined;
  if (offset === 'Z') return '+00:00';
  if (typeof offset !== 'string') return null;
  const m = OFFSET_RE.exec(offset);
  if (!m || Number(m[2]) > 23 || Number(m[3]) > 59) return null;
  return offset;
}

function candidatesFor(fmt, local) {
  const offsets = new Set(
    [local.naive - DAY_MS, local.naive, local.naive + DAY_MS].map((ms) => offsetMinutes(fmt, ms)),
  );
  const byUtc = new Map();
  for (const off of offsets) {
    const utcMs = local.naive - off * 60 * 1000;
    if (localString(fmt, utcMs) === local.text) {
      byUtc.set(utcMs, { offset: formatOffset(off), utc: new Date(utcMs).toISOString() });
    }
  }
  return [...byUtc.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]);
}

export function resolveLocalTime(localTime, zone, offset) {
  try {
    const local = parseLocal(localTime);
    if (!local) return { kind: 'invalid', reason: 'bad_local_time' };
    const wanted = parseOffset(offset);
    if (wanted === null) return { kind: 'invalid', reason: 'bad_offset' };
    const fmt = formattersFor(zone);
    if (!fmt) return { kind: 'invalid', reason: 'unknown_zone' };

    const candidates = candidatesFor(fmt, local);
    if (wanted !== undefined) {
      const hit = candidates.find((c) => c.offset === wanted);
      return hit ? { kind: 'resolved', utc: hit.utc, offset: hit.offset } : { kind: 'offset_mismatch', candidates };
    }
    if (candidates.length === 1) return { kind: 'resolved', utc: candidates[0].utc, offset: candidates[0].offset };
    if (candidates.length === 0) return { kind: 'nonexistent' };
    return { kind: 'ambiguous', candidates };
  } catch {
    return { kind: 'invalid', reason: 'unknown_zone' };
  }
}

export function formatForZone(utcIso, zone) {
  const fmt = formattersFor(zone);
  if (!fmt) throw new Error('unknown time zone');
  const ms = typeof utcIso === 'string' && utcIso.endsWith('Z') ? Date.parse(utcIso) : NaN;
  if (Number.isNaN(ms)) throw new Error('invalid UTC instant');
  return `${localString(fmt, ms)} (UTC${formatOffset(offsetMinutes(fmt, ms))}, ${zone})`;
}

export function checkZones(zones) {
  if (!Array.isArray(zones)) throw new Error('checkZones expects an array of zone names');
  const bad = zones.filter((z) => !formattersFor(z));
  if (bad.length > 0) throw new Error(`unresolvable time zones: ${bad.map(String).join(', ')}`);
}
