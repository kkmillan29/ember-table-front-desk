// Shared test helpers (WP-00). Every call returns a fresh deep copy read from disk,
// so no test can leak state into another. Fixture files are only ever read.
import { readFileSync } from 'node:fs';
import { createStore } from '../src/store/index.js';
import { createApp } from '../src/api/index.js';

const SEED_URL = new URL('../fixtures/solution-architect/seed.json', import.meta.url);
const OVERLAY_URL = new URL('../fixtures/demo/overlay.json', import.meta.url);

export function loadSeed() {
  return JSON.parse(readFileSync(SEED_URL, 'utf8'));
}

export function loadOverlay() {
  return JSON.parse(readFileSync(OVERLAY_URL, 'utf8'));
}

// overlay: true loads fixtures/demo/overlay.json; an object is used as the overlay itself.
export function freshStore({ overlay } = {}) {
  const overlayData = overlay === true ? loadOverlay() : overlay || undefined;
  return createStore(loadSeed(), overlayData);
}

// WP-11: a fresh app from a fresh seed copy. The env is explicit (never process.env), so
// tests do not depend on the shell. overlay: true sets DEMO_OVERLAY=1.
export function freshApp({ overlay = false, env = {} } = {}) {
  return createApp(loadSeed(), { ...(overlay ? { DEMO_OVERLAY: '1' } : {}), ...env });
}

// One request through app.handle. user = X-Demo-User value (omitted when falsy).
export function call(app, user, method, path, body) {
  const headers = user ? { 'x-demo-user': user } : {};
  return app.handle({ method, path, headers, body });
}
