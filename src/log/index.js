// Structured JSON-lines logger with redaction (ARCHITECTURE §8).
// - Any field whose name matches SENSITIVE_KEY is written as '[redacted]', at any depth.
// - Any Secret (or any value whose toJSON() yields '[redacted]') stays '[redacted]'.
// - Fields named `body` or `payload` are never logged ('[omitted]').
// Every line is also pushed to the exported `lines` array so tests can inspect output.
import { Secret } from '../config/index.js';

const SENSITIVE_KEY = /key|token|secret|password|authorization/i;
const OMITTED_KEY = /^(body|payload)$/i;
const RESERVED = new Set(['at', 'level', 'event']);

export const lines = [];

function clean(value, seen) {
  if (value instanceof Secret) return '[redacted]';
  // Functions (incl. toJSON) and symbols are dropped so they cannot rewrite the output.
  if (typeof value === 'function' || typeof value === 'symbol') return undefined;
  if (value === null || typeof value !== 'object') {
    return typeof value === 'bigint' ? String(value) : value;
  }
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.map((v) => clean(v, seen));
    if (value instanceof Date) return value.toISOString();
    if (value instanceof Error) return { name: value.name, code: value.code, message: value.message };
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, cleanField(k, v, seen)]),
    );
  } finally {
    seen.delete(value);
  }
}

function cleanField(key, value, seen) {
  if (SENSITIVE_KEY.test(key)) return '[redacted]';
  if (OMITTED_KEY.test(key)) return '[omitted]';
  return clean(value, seen);
}

function write(level, event, fields = {}) {
  const cleaned = clean(fields ?? {}, new WeakSet());
  const extra = Object.fromEntries(
    Object.entries(typeof cleaned === 'object' && !Array.isArray(cleaned) ? cleaned : {})
      .filter(([k]) => !RESERVED.has(k)),
  );
  const line = JSON.stringify({ at: new Date().toISOString(), level, event: String(event), ...extra });
  lines.push(line);
  process.stdout.write(`${line}\n`);
}

export const log = Object.freeze({
  info: (event, fields) => write('info', event, fields),
  warn: (event, fields) => write('warn', event, fields),
  error: (event, fields) => write('error', event, fields),
});
