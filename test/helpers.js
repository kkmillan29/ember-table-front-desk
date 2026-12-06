// Shared test helpers (WP-00). Every call returns a fresh deep copy read from disk,
// so no test can leak state into another. Fixture files are only ever read.
import { readFileSync } from 'node:fs';
import { createStore } from '../src/store/index.js';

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
