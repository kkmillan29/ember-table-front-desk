// Shared black-box harness for test/checks/ (WP-14, QA). Not a test itself.
// Every call to newApp() builds a fresh app from a fresh copy of the seed on disk.
import { readFileSync } from 'node:fs';
import { createApp } from '../../src/api/index.js';

const SEED_URL = new URL('../../fixtures/solution-architect/seed.json', import.meta.url);

export const TODO = { todo: 'waits for WP-11' };

export function loadSeed() {
  return JSON.parse(readFileSync(SEED_URL, 'utf8'));
}

export function newApp() {
  const app = createApp(loadSeed(), { DEMO_OVERLAY: '1' });
  const call = async (user, method, path, body) => {
    const headers = user ? { 'x-demo-user': user } : {};
    return app.handle({ method, path, headers, body });
  };
  return { app, call };
}

// ARCHITECTURE §4 fixes HttpError(status, code, message) but not the JSON body shape.
// Accept {error:'code'}, {error:{code}} or {code}; the assertion is on the code value.
export function errCode(body) {
  if (!body) return undefined;
  if (typeof body.error === 'string') return body.error;
  if (body.error && typeof body.error.code === 'string') return body.error.code;
  return body.code;
}

export function candidatesOf(body) {
  return body?.candidates ?? body?.error?.candidates ?? body?.details?.candidates;
}

// Approve returns {request, repeated}; create/get/clarify return the request (§4).
export function requestOf(body) {
  return body && body.request && typeof body.request === 'object' ? body.request : body;
}

export function listOf(body) {
  return Array.isArray(body) ? body : body?.requests ?? body?.notifications ?? body?.items;
}

export async function createRequest(call, user, body) {
  const res = await call(user, 'POST', '/requests', body);
  if (res.status !== 201) throw new Error(`create failed: ${res.status} ${JSON.stringify(res.body)}`);
  return requestOf(res.body);
}

export async function notificationsFor(call, user, requestId) {
  const res = await call(user, 'GET', `/notifications?request=${encodeURIComponent(requestId)}`);
  return { status: res.status, rows: listOf(res.body) };
}

export const pairs = (rows) =>
  rows.map((r) => `${r.event}->${r.recipient}:${r.status}`).sort();
