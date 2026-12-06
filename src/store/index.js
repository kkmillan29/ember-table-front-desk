// In-memory, tenant-scoped store (ARCHITECTURE §3.2, §4, §5).
// - Every tenant-owned read/write takes tenantId first and filters on it; another tenant's
//   record looks exactly like a missing one. notifications.listAll is the only cross-tenant
//   read and exists for startup crash recovery (dispatchPending) only.
// - The seed is deep-copied; the fixture file is never written.
// - Every value handed out is a copy, so callers can only change state through the repos.
// - atomically(fn) snapshots all state and restores it if fn throws.
import { HttpError } from '../errors.js';

const copy = (v) => (v === undefined || v === null ? null : structuredClone(v));

function requireTenant(tenantId) {
  if (typeof tenantId !== 'string' || tenantId === '') {
    throw new Error('store: tenantId is required');
  }
}

function forbidFields(patch, fields, what) {
  for (const f of fields) {
    if (patch && Object.hasOwn(patch, f)) throw new Error(`store: ${what} patch may not change ${f}`);
  }
}

function matches(record, filter = {}) {
  return Object.entries(filter ?? {}).every(([k, v]) =>
    (Array.isArray(v) ? v.includes(record[k]) : record[k] === v));
}

function loadState(seed, overlay) {
  const s = structuredClone(seed ?? {});
  const o = structuredClone(overlay ?? {});
  const users = [...(s.users ?? []), ...(o.users ?? [])];
  const userMap = new Map();
  for (const u of users) {
    if (userMap.has(u.id)) throw new Error(`store: duplicate user id ${u.id}`);
    userMap.set(u.id, u);
  }
  const requests = new Map();
  for (const r of s.requests ?? []) {
    // Loaded as given; times are resolved later by the time module, never here.
    requests.set(r.id, { ...r, utc: null, time_status: 'unchecked', version: 1 });
  }
  return {
    locations: new Map((s.locations ?? []).map((l) => [l.id, l])),
    users: userMap,
    requests,
    notifications: new Map(),
    notificationKeys: new Map(),
    seq: 0,
  };
}

export function createStore(seed, overlay) {
  let state = loadState(seed, overlay);

  const clock = () => new Date().toISOString();

  const scopedRequest = (tenantId, id) => {
    const r = state.requests.get(id);
    return r && r.tenant === tenantId ? r : null;
  };
  const scopedNotification = (tenantId, id) => {
    const n = state.notifications.get(id);
    return n && n.tenant === tenantId ? n : null;
  };

  const requests = Object.freeze({
    get(tenantId, id) {
      requireTenant(tenantId);
      return copy(scopedRequest(tenantId, id));
    },
    list(tenantId, filter) {
      requireTenant(tenantId);
      return [...state.requests.values()]
        .filter((r) => r.tenant === tenantId && matches(r, filter))
        .map(copy);
    },
    insert(tenantId, req) {
      requireTenant(tenantId);
      if (req?.tenant !== undefined && req.tenant !== tenantId) {
        throw new Error('store: request tenant does not match tenantId');
      }
      if (!req?.id) throw new Error('store: request id is required');
      if (state.requests.has(req.id)) throw new HttpError(409, 'conflict', 'request id already exists');
      const record = { ...structuredClone(req), tenant: tenantId, version: 1 };
      state.requests.set(record.id, record);
      return copy(record);
    },
    update(tenantId, id, expectedVersion, patch) {
      requireTenant(tenantId);
      forbidFields(patch, ['id', 'tenant', 'version'], 'request');
      const current = scopedRequest(tenantId, id);
      if (!current) throw new HttpError(404, 'not_found', 'request not found');
      if (current.version !== expectedVersion) {
        throw new HttpError(409, 'conflict', 'request was changed by someone else');
      }
      const next = { ...current, ...structuredClone(patch ?? {}), version: current.version + 1 };
      state.requests.set(id, next);
      return copy(next);
    },
  });

  const notifications = Object.freeze({
    insertIfAbsent(row) {
      requireTenant(row?.tenant);
      if (typeof row.key !== 'string' || row.key === '') throw new Error('store: notification key is required');
      const existingId = state.notificationKeys.get(row.key);
      if (existingId !== undefined) {
        const existing = state.notifications.get(existingId);
        if (existing.tenant !== row.tenant) throw new Error('store: notification key collides across tenants');
        return { row: copy(existing), inserted: false };
      }
      state.seq += 1;
      const id = row.id ?? `N-${state.seq}`;
      if (state.notifications.has(id)) throw new HttpError(409, 'conflict', 'notification id already exists');
      const now = clock();
      const record = { created_at: now, updated_at: now, ...structuredClone(row), id };
      state.notifications.set(id, record);
      state.notificationKeys.set(record.key, id);
      return { row: copy(record), inserted: true };
    },
    get(tenantId, id) {
      requireTenant(tenantId);
      return copy(scopedNotification(tenantId, id));
    },
    update(tenantId, id, patch) {
      requireTenant(tenantId);
      forbidFields(patch, ['id', 'key', 'tenant'], 'notification');
      const current = scopedNotification(tenantId, id);
      if (!current) throw new HttpError(404, 'not_found', 'notification not found');
      const next = { ...current, ...structuredClone(patch ?? {}), updated_at: clock() };
      state.notifications.set(id, next);
      return copy(next);
    },
    list(tenantId, filter) {
      requireTenant(tenantId);
      return [...state.notifications.values()]
        .filter((n) => n.tenant === tenantId && matches(n, filter))
        .map(copy);
    },
    // Startup crash recovery only (dispatchPending). Not for request handling.
    listAll({ status } = {}) {
      return [...state.notifications.values()]
        .filter((n) => status === undefined || n.status === status)
        .map(copy);
    },
  });

  const users = Object.freeze({
    get(id) {
      return copy(state.users.get(id));
    },
    list() {
      return [...state.users.values()].map(copy);
    },
    // Changes the in-memory runtime copy only (e.g. the demo destination toggle).
    update(id, patch) {
      forbidFields(patch, ['id', 'tenant'], 'user');
      const current = state.users.get(id);
      if (!current) throw new HttpError(404, 'not_found', 'user not found');
      const next = { ...current, ...structuredClone(patch ?? {}) };
      state.users.set(id, next);
      return copy(next);
    },
  });

  const locations = Object.freeze({
    get(id) {
      return copy(state.locations.get(id));
    },
  });

  const store = {
    requests,
    notifications,
    users,
    locations,
    clock,
    // Runs fn(store) synchronously. If fn throws, every write made inside it is undone.
    // Each call (nested or not) snapshots, so an inner failure is undone even when an
    // outer fn catches the error.
    atomically(fn) {
      if (typeof fn !== 'function' || fn.constructor?.name === 'AsyncFunction') {
        throw new Error('store: atomically requires a synchronous fn');
      }
      const snapshot = structuredClone(state);
      try {
        const result = fn(store);
        if (result && typeof result.then === 'function') {
          throw new Error('store: atomically requires a synchronous fn');
        }
        return result;
      } catch (err) {
        state = snapshot;
        throw err;
      }
    },
  };
  return Object.freeze(store);
}
