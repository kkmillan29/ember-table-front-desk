// Shared black-box harness for test/checks/ (WP-14, QA). Not a test itself.
// Every call to newApp() builds a fresh app from a fresh copy of the seed on disk.
// Response shapes are the fixed contract; each accessor asserts the shape, no fallbacks.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createApp } from '../../src/api/index.js';

const SEED_URL = new URL('../../fixtures/solution-architect/seed.json', import.meta.url);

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

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Errors: {error, message}
export function errCode(body) {
  assert.ok(isObj(body), 'error body is an object');
  assert.equal(typeof body.error, 'string', 'error body has string `error`');
  assert.equal(typeof body.message, 'string', 'error body has string `message`');
  return body.error;
}

// 422 ambiguous_local_time: {error, message, candidates:[{offset, utc}]}
export function candidatesOf(body) {
  assert.ok(Array.isArray(body.candidates), 'body.candidates is an array');
  return body.candidates;
}

// POST /requests, GET /requests/:id, clarify -> request object
export function requestBody(body) {
  assert.ok(isObj(body) && typeof body.id === 'string', 'body is a request object');
  return body;
}

// approve/reject -> {request, repeated}
export function decisionOf(body) {
  assert.ok(isObj(body) && isObj(body.request), 'decision body has `request`');
  assert.equal(typeof body.repeated, 'boolean', 'decision body has boolean `repeated`');
  return body;
}

// GET /requests -> {requests:[...]}
export function requestsOf(body) {
  assert.ok(isObj(body) && Array.isArray(body.requests), 'body.requests is an array');
  return body.requests;
}

// GET /notifications -> {notifications:[...]}
export function notificationsOf(body) {
  assert.ok(isObj(body) && Array.isArray(body.notifications), 'body.notifications is an array');
  return body.notifications;
}

// POST /notifications/:id/retry -> {notification, delivered}
export function retryOf(body) {
  assert.ok(isObj(body) && isObj(body.notification), 'retry body has `notification`');
  assert.equal(typeof body.delivered, 'boolean', 'retry body has boolean `delivered`');
  return body;
}

// PUT /me/notification-destination -> {user_id, enabled}
export function destinationOf(body) {
  assert.ok(isObj(body) && typeof body.user_id === 'string', 'destination body has `user_id`');
  assert.equal(typeof body.enabled, 'boolean', 'destination body has boolean `enabled`');
  return body;
}

// Store repository list calls return arrays (ARCHITECTURE §4).
export function storeList(value) {
  assert.ok(Array.isArray(value), 'store list returns an array');
  return value;
}

export async function createRequest(call, user, body) {
  const res = await call(user, 'POST', '/requests', body);
  assert.equal(res.status, 201, `create failed: ${res.status} ${JSON.stringify(res.body)}`);
  return requestBody(res.body);
}

export async function notificationsFor(call, user, requestId) {
  const res = await call(user, 'GET', `/notifications?request=${encodeURIComponent(requestId)}`);
  return { status: res.status, rows: res.status === 200 ? notificationsOf(res.body) : undefined };
}

export const pairs = (rows) =>
  rows.map((r) => `${r.event}->${r.recipient}:${r.status}`).sort();
