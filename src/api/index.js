// WP-11 HTTP API (ARCHITECTURE §4). Framework-free: handle() takes {method, path, headers,
// body} and returns {status, body}, so tests run without a port. Every route goes through
// identity.resolveActor → authz → service. Error bodies are {error, message} and never
// carry config values. Config is loaded for its fail-closed check and never exposed.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { HttpError } from '../errors.js';
import { loadConfig } from '../config/index.js';
import { createStore } from '../store/index.js';
import { resolveActor } from '../identity/index.js';
import * as time from '../time/index.js';
import * as notify from '../notify/index.js';
import { log } from '../log/index.js';
import { FORBIDDEN_FIELDS } from '../requests/shared.js';
import { ROUTES } from './routes.js';

const OVERLAY_URL = new URL('../../fixtures/demo/overlay.json', import.meta.url);
const MAX_BODY_BYTES = 64 * 1024;

const errorBody = (code, message, extra = {}) => ({ error: code, message, ...extra });

// Seeded requests: resolve with the location register zone. Never guess: anything other
// than exactly one valid instant is held as needs_clarification.
function resolveSeededTimes(store, seed) {
  for (const s of seed.requests ?? []) {
    const req = store.requests.get(s.tenant, s.id);
    if (!req) continue;
    const loc = store.locations.get(req.location);
    const ok = loc && loc.tenant === req.tenant;
    const r = ok ? time.resolveLocalTime(req.local_time, loc.zone, req.offset ?? undefined) : { kind: 'invalid' };
    const patch = r.kind === 'resolved'
      ? { zone: loc.zone, offset: r.offset, utc: r.utc, time_status: 'resolved' }
      : { utc: null, time_status: 'needs_clarification', ...(ok ? { zone: loc.zone } : {}) };
    store.requests.update(req.tenant, req.id, req.version, patch);
  }
}

function parseBody(body) {
  let value = body;
  if (typeof body === 'string') {
    if (body.trim() === '') return {};
    try {
      value = JSON.parse(body);
    } catch {
      throw new HttpError(400, 'bad_json', 'request body is not valid JSON');
    }
  }
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'invalid_body', 'request body must be a JSON object');
  }
  const bad = FORBIDDEN_FIELDS.find((f) => Object.hasOwn(value, f));
  if (bad) throw new HttpError(400, 'field_not_allowed', `field "${bad}" may not be supplied`);
  return value;
}

function lowerHeaders(headers) {
  return Object.fromEntries(Object.entries(headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
}

function match(method, pathname) {
  for (const [m, pattern, handler] of ROUTES) {
    const hit = m === method ? pattern.exec(pathname) : null;
    if (hit) {
      const params = hit.slice(1).map((p) => decodeURIComponent(p));
      // An id that decodes to a path segment like '..' or contains '/' names no record.
      if (params.some((p) => p === '.' || p === '..' || p.includes('/'))) return null;
      return { handler, params };
    }
  }
  return null;
}

function toResponse(err) {
  if (err instanceof HttpError) {
    const extra = Array.isArray(err.candidates) ? { candidates: err.candidates } : {};
    return { status: err.status, body: errorBody(err.code, err.message, extra) };
  }
  if (err instanceof URIError) return { status: 404, body: errorBody('not_found', 'route not found') };
  log.error('unhandled_error', { error: { name: err?.name } });
  return { status: 500, body: errorBody('internal', 'internal error') };
}

export function createApp(seed, env = process.env) {
  loadConfig(env, seed?.config); // throws unless NOTIFICATION_MODE is local_stub
  const overlay = env?.DEMO_OVERLAY === '1' ? JSON.parse(readFileSync(OVERLAY_URL, 'utf8')) : undefined;
  const store = createStore(seed, overlay);
  time.checkZones((seed?.locations ?? []).map((l) => l.zone));
  resolveSeededTimes(store, seed ?? {});
  notify.dispatchPending(store);

  function handle({ method, path, headers, body } = {}) {
    try {
      const raw = String(path ?? '');
      // Only a single-slash absolute path is routed; no dot-segment or authority normalization.
      const route = raw.startsWith('/') && !raw.startsWith('//')
        ? match(String(method ?? '').toUpperCase(), raw.split('?')[0]) : null;
      if (!route) return { status: 404, body: errorBody('not_found', 'route not found') };
      const actor = resolveActor(lowerHeaders(headers), store);
      const parsed = parseBody(body);
      const query = new URLSearchParams(raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : '');
      return route.handler({ store, actor, params: route.params, query, body: parsed });
    } catch (err) {
      return toResponse(err);
    }
  }

  return Object.freeze({ handle, store });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        req.removeAllListeners('data');
        req.resume(); // drain the rest so the 413 reaches the client
        reject(new HttpError(413, 'body_too_large', 'request body too large'));
      } else chunks.push(c);
    });
    req.on('end', () => resolve(chunks.length ? Buffer.concat(chunks).toString('utf8') : undefined));
    req.on('error', reject);
  });
}

export function startServer(app, port = 3000) {
  const server = http.createServer(async (req, res) => {
    let result;
    try {
      const body = await readBody(req);
      result = app.handle({ method: req.method, path: req.url, headers: req.headers, body });
    } catch (err) {
      result = toResponse(err);
    }
    if (res.destroyed) return;
    const close = result.status === 413 ? { connection: 'close' } : {};
    res.writeHead(result.status, { 'content-type': 'application/json; charset=utf-8', ...close });
    res.end(JSON.stringify(result.body));
  });
  server.listen(port, '127.0.0.1');
  return server;
}
