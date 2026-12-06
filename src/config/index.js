// Config (ARCHITECTURE §8). Environment variables win; the seed `config` block is only a
// local demo default and is treated as an inert fixture. Secret-like values are wrapped
// in `Secret` so they cannot leak through String(), JSON or util.inspect.
import util from 'node:util';

const REDACTED = '[redacted]';
const ALLOWED_MODES = Object.freeze(['local_stub']);

export class Secret {
  #value;

  constructor(value) {
    this.#value = value;
    Object.freeze(this);
  }

  // Only code that actually uses the credential calls this. Nothing in this slice does.
  reveal() {
    return this.#value;
  }

  toString() {
    return REDACTED;
  }

  toJSON() {
    return REDACTED;
  }

  [Symbol.toPrimitive]() {
    return REDACTED;
  }

  [util.inspect.custom]() {
    return REDACTED;
  }
}

// An empty string (e.g. `API_KEY=` copied from .env.example) counts as unset.
function pick(envValue, seedValue) {
  if (typeof envValue === 'string' && envValue !== '') return envValue;
  if (seedValue === undefined || seedValue === null || seedValue === '') return undefined;
  return seedValue;
}

export function loadConfig(env = {}, seedConfig = {}) {
  const e = env ?? {};
  const s = seedConfig ?? {};

  const notificationMode = pick(e.NOTIFICATION_MODE, s.notification_mode ?? s.NOTIFICATION_MODE);
  if (!ALLOWED_MODES.includes(notificationMode)) {
    // Fail closed. The message names the variable and the allowed value, never the given value.
    throw new Error('invalid config: NOTIFICATION_MODE must be local_stub');
  }

  const apiKey = pick(e.API_KEY, s.API_KEY);

  return Object.freeze({
    notificationMode,
    apiKey: apiKey === undefined ? null : new Secret(String(apiKey)),
  });
}
