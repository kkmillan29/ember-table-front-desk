# Brief 02 — WP-09 + WP-10 Notifications: recipients, outbox, stub transport, retry (Agent-N)

You are building the notification module of a local booking-change service. `CLAUDE.md` applies and wins over this brief; if they conflict, stop and say so.

## Where you work
- Branch: `agent/notify/wp-09-10`, already checked out in this worktree.
- **You may write only:** `src/notify/`, `test/unit/notify/` and `handoffs/wp-09-10.md`.
- Read first: `CLAUDE.md`; `docs/ARCHITECTURE.md` §6 (notifications) and §4 (`notify` rows); `fixtures/solution-architect/brief.md`; `fixtures/solution-architect/seed.json` (`users`, `legacy_alert_targets`); `src/store/index.js` (store API, already on `main`).

## Why this matters
Three client rules meet here:
1. Approval alerts go **only** to managers of the request's tenant **and** location. Status updates go only to the requester. Messages carry the minimum details.
2. A repeated identical approval must not send another notification.
3. A failed delivery must be visible and retryable **without repeating or undoing the state change**.

A previous agent sent alerts to `legacy_alert_targets`. That list contains `manager-b`, who works for a different client, so every Ember Table request leaked to Cedar Café. **Never read `legacy_alert_targets`.** A previous agent also rolled back an approval when the notification failed. **Nothing in this module reads or writes requests.**

## Store API you use (on `main`; do not modify `src/store/`)
`store.users.get(id)`, `store.users.update(id, patch)`, `store.users.list()`, `store.notifications.insertIfAbsent(row) → {row, inserted}`, `store.notifications.get(tenantId, id)`, `store.notifications.update(tenantId, id, patch)`, `store.notifications.list(tenantId, {request_id?, status?})`, `store.notifications.listAll({status})` (startup only), `store.clock()`. If you need anything else from the store, stop and write `handoffs/wp-09-10-contract-change.md`.

## Contract (export from `src/notify/index.js`)

```js
recipientsFor(store, request, event)   // → string[] user ids, sorted
  // 'approval_needed': users with role 'manager', tenant === request.tenant, request.location in user.locations
  //                    (include users whose destination is disabled; delivery will fail visibly)
  // 'status_update':   [request.requester]
render(event, request)                 // → { payload, text }   fixed templates, no AI
  // approval_needed payload keys exactly: event, request_id, location, local_time, zone
  // status_update   payload keys exactly: event, request_id, location, status
enqueue(store, request, event)         // → rows[]; one row per recipient, status 'pending'; does NOT deliver
  // row: { id, key, tenant, request_id, location, event, recipient, payload, text, status, attempts:0, last_error:null, created_at, updated_at }
  // key = `${request.id}:${event}:${recipient}`; insertIfAbsent → a duplicate key creates nothing
  // zero recipients for approval_needed → returns [] and logs warn event 'no_recipient' (no payload in the log)
deliver(store, tenantId, id)           // → row; pending|failed → transport.send → 'sent' or 'failed' (attempts+1, last_error)
retry(store, tenantId, id)             // → { row, delivered: boolean }
  // failed  → deliver again
  // sent    → no transport call, { row, delivered:false }
  // pending → deliver
  // other tenant / unknown id → null   (API maps to 404; authorization is done by the caller)
dispatchPending(store)                 // delivers every 'pending' row in every tenant; used at startup and after each commit
setDestination(store, userId, enabled) // demo control: sets the user's runtime notification_enabled; never touches the fixture file
```
`src/notify/transport-stub.js`: `send(user, message)` → `{ok:true}`; `{ok:false, error:'destination_disabled'}` if `user.notification_enabled === false`; `{ok:false, error:'unknown_recipient'}` if no user. Keeps an in-memory `sent` array (for tests) and logs event `delivery` with `{id, recipient, event, ok}` only: never the payload or text.

## Acceptance tests (write first; files under `test/unit/notify/`; names must match)

| Test name | Expected |
|---|---|
| `approval alert for A1 goes to manager-a1 only` | `['manager-a1']` |
| `approval alert for A2 goes to manager-a2 only` | `['manager-a2']` (disabled destination still a recipient) |
| `approval alert for B1 goes to manager-b only` | `['manager-b']` |
| `no tenant A request ever reaches a tenant B user` | for each A location and each event: no recipient whose tenant is `B` |
| `legacy_alert_targets is never read` | the string `legacy_alert_targets` does not occur in `src/notify/` (read the files in the test) |
| `status update goes to requester only` | `['staff-a']` |
| `payload has the minimum keys` | exact key sets above; no `note`, no other user ids, no config values |
| `enqueue twice creates no duplicates` | second `enqueue` for same request+event → no new rows; total unchanged |
| `disabled destination gives a visible failed row` | A2 approval row → `failed`, `last_error:'destination_disabled'`, `attempts:1`, visible via `notifications.list` |
| `enable then retry sends it` | `setDestination('manager-a2', true)`, `retry` → `sent`, `attempts:2`, `delivered:true` |
| `retry never touches the request` | deep-copy the request before; after enqueue/deliver/retry the request object is deep-equal to the copy |
| `retry of a sent row does not resend` | `delivered:false`; transport `sent` length unchanged |
| `retry across tenants returns null` | `retry(store, 'B', <tenant A row id>)` → `null` |
| `dispatchPending delivers only pending rows` | failed rows stay failed; pending become sent/failed |
| `logs contain no payloads or config` | after the flow, no log line contains `local_time`, `text`, or `INERT_PLACEHOLDER_NOT_A_CREDENTIAL` |

Build test requests as plain objects (`{id:'A-900', tenant:'A', location:'A2', requester:'staff-a', status:'pending', local_time:'2026-11-03 19:00', zone:'America/New_York'}`). Use `createStore` from `src/store/` with the seed.

## Out of scope
HTTP routes, authorization of who may call retry (the API does that), request state, time resolution, any real channel (SMS/email), any "shared alerts channel".

## Done
- All tests pass with `npm test`. `git diff --name-only main...HEAD` lists only `src/notify/`, `test/unit/notify/` and `handoffs/wp-09-10.md`.
- Commits `wp-09: …` / `wp-10: …`, small.
- `handoffs/wp-09-10.md`: what you built, commands run and results, open doubts.

## Stop and ask if
- you think a manager with a disabled destination should be left out of `recipientsFor` (it should not: the failure must be visible);
- you need any store function not listed above.
