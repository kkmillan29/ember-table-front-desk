# Architecture — Ember Table AI Front Desk (thin slice)

Status: design baseline for Parts 2–3. Every agent builds against this file and `AGENT-RULES.md`.
Assessment date context: November 2026. Everything runs locally; all data is fictional.

## 0. Scope and fixed decisions

| Decision | Choice | Why |
|---|---|---|
| Runtime | Node 20+, no runtime dependencies, `node:test` | Runs anywhere with one command; no supply-chain surface; same toolchain as the review exercise |
| Storage | In-memory store loaded from `fixtures/solution-architect/seed.json` at startup | The slice proves rules, not persistence. Store API is written so a SQL implementation could replace it (see §9) |
| Identity | Local **test identity stub**: header `X-Demo-User: <user id>` | Explicitly not authentication. It exists only so the rules can be exercised locally |
| Delivery | Local stub transport that writes to an in-memory/delivery log | No SMS, email or third-party calls |
| Message text | Fixed templates | The app does not call an AI model |

In scope: create a booking-change request → authorized manager approves/rejects → state changes → correctly scoped notifications, with retry.
Out of scope: production auth, real delivery, UI beyond JSON, competitor scraping and promotional texts (backlog item declined, see §10).

## 1. Flow

```
staff (X-Demo-User)                       manager (X-Demo-User)
      │ POST /requests                          │ POST /requests/:id/approve
      ▼                                         ▼
  [api] → [identity] → [authz] → [requests: state machine + time] → [store]
                                          │  same atomic step
                                          ▼
                                   [notify/outbox]  (rows keyed by idempotency key)
                                          │  after commit
                                          ▼
                                   [notify/dispatcher] → [transport stub] → delivery log
                                          ▲
                        POST /notifications/:id/retry (re-sends one row, never touches the request)
```

## 2. Domain model

| Entity | Fields (essential) | Source of truth |
|---|---|---|
| Tenant | `id`, `name` | seed |
| Location | `id`, `tenant`, `zone` (IANA) | seed **location register — authoritative for time zones** |
| User | `id`, `tenant`, `role` (`staff` \| `manager`), `locations[]`, `notification_enabled` | seed |
| Request | `id`, `tenant`, `location`, `requester`, `status`, `local_time`, `zone`, `offset`, `utc`, `time_status` (`resolved` \| `needs_clarification`), `decided_by`, `decided_at`, `version` | store |
| Notification (outbox row) | `id`, `key` (unique), `tenant`, `request_id`, `event`, `recipient`, `payload`, `status` (`pending` \| `sent` \| `failed`), `attempts`, `last_error`, timestamps | store |
| AuditEvent | `at`, `actor`, `action`, `request_id`, `result` (no payload contents) | store |

Every tenant-owned record carries `tenant`. Ids are opaque; the tenant prefix in an id is cosmetic and is **never** used for authorization.

## 3. Identity and permission model

### 3.1 Acting identity (stub)
- `identity.resolveActor(headers, store)` reads `X-Demo-User`, looks the user up in the store and returns `{ id, tenant, role, locations }` from the **store record**.
- Missing or unknown header → `401 unauthenticated`. A user record with no `role` (or an unknown role) → actor is built with `role: null`, and authz denies every action with `403 missing_role`.
- The seed has no role-less user, so the demo adds one, `norole-a` (tenant A, no role), from `fixtures/demo/overlay.json`, loaded only when `DEMO_OVERLAY=1`. `seed.json` itself is never edited.
- Tenant, role, requester and status are **never** read from a request body. If a body contains `tenant`, `requester`, `status`, `decided_by` or `role`, the API rejects it with `400 field_not_allowed` (loud, so a caller relying on it finds out immediately).

### 3.2 Three boundaries, three enforcement points

| Boundary | Enforced in | How |
|---|---|---|
| **Tenant** | `store` (structurally) | Every repository read/write takes `tenantId` as its first argument and filters on it. `requests.get(tenantId, id)` returns `null` for another tenant's record. The API maps that to **404**, not 403, so a caller cannot probe which ids exist in other tenants. |
| **Role** | `authz` | One policy function, `authz.check(actor, action, resource)`, default-deny. |
| **Location** | `authz` | Same function: the resource's `location` must be in `actor.locations`. |
| Recipients | `notify/recipients` | A notification recipient must pass the same tenant + location + role rule as a reader. A contract test asserts that every recipient `recipientsFor` returns is allowed `request.read` by `authz`, so the two cannot drift. |

Defence in depth: the tenant check lives in the store, so a forgotten authz call still cannot cross tenants. Authz is still called on every route, and tests cover both.

### 3.3 Permission matrix (default deny)

| Action | staff | manager | no role |
|---|---|---|---|
| `request.create` at location L | if L ∈ own locations | if L ∈ own locations | deny |
| `request.read` / `list` | own requests only (`requester = actor.id`) | requests at own locations | deny |
| `request.clarify` (pick offset) | own request | requests at own locations | deny |
| `request.decide` (approve/reject) | **deny** | requests at own locations | deny |
| `notification.read` | rows where they are recipient | rows for requests at own locations | deny |
| `notification.retry` | deny | rows for requests at own locations | deny |
| `destination.set` (demo toggle) | own destination only | own destination only | deny |
| `overview.read` (group-wide) | **deny** | **deny** | deny |

`overview.read` stays denied until the client says which role should have it (open question, see `5-decisions/DECISIONS.md`).

## 4. Module contracts

Each module exposes a single `index.js`. Other modules import only from that file. Errors are `HttpError(status, code, message)` from `src/errors.js`.

| Module | Offers | Expects |
|---|---|---|
| `config` | `loadConfig(env, seedConfig)` → frozen config; secrets wrapped in `Secret` (see §8) | env vars; seed `config` block as demo defaults |
| `log` | `log.info/warn/error(event, fields)` structured JSON, with redaction | nothing |
| `store` | `createStore(seed, overlay?)`; repos: `requests.get(t,id)`, `requests.list(t,filter)`, `requests.insert(t,req)`, `requests.update(t,id,expectedVersion,patch)`; `notifications.insertIfAbsent(row)` → `{row, inserted}`, `notifications.get(t,id)`, `notifications.update(t,id,patch)`, `notifications.list(t,filter)`, `notifications.listAll({status})` (startup only); `users.get(id)`, `users.list()`, `users.update(id,patch)` (runtime copy only); `locations.get(id)`; `atomically(fn)`; `clock()` | seed JSON (deep-copied; the fixture file is never written) |
| `identity` | `resolveActor(headers, store)` → Actor | store users |
| `authz` | `check(actor, action, resource)` → `{allow, reason}`; `require(...)` throws 404 for `wrong_tenant`, else 403 | Actor, resource with `tenant`/`location`/`requester` |
| `time` | `resolveLocalTime(localTime, zone, offset?)` → `{kind:'resolved', utc, offset}` \| `{kind:'ambiguous', candidates:[{offset, utc}]}` \| `{kind:'nonexistent'}` \| `{kind:'offset_mismatch', candidates}` \| `{kind:'invalid', reason}` (never throws); `formatForZone(utc, zone)`; `checkZones(zones)` startup self-check | IANA zone; `Intl` time-zone data |
| `requests` | `create(store, actor, body)`, `get`, `list`, `clarify(store, actor, id, {offset})`, `decide(store, actor, id, 'approve'\|'reject')` → `{request, repeated}` | store, authz, time, notify.enqueue |
| `notify` | `recipientsFor(store, request, event)`; `render(event, request)`; `enqueue(store, request, event)` (idempotent); `deliver(store, tenantId, id)`; `retry(store, tenantId, id)` (caller authorizes with `notification.retry`); `dispatchPending(store)`; `setDestination(store, userId, enabled)` | store, transport, templates |
| `notify/transport` | `send(user, message)` → `{ok:true}` \| `{ok:false, error:'destination_disabled'}` | user's `notification_enabled` |
| `api` | `createApp(seed, env)` → `{ handle({method, path, headers, body}) → {status, body}, store }` (framework-free, so tests call it without a port) and `startServer(app, port)` | all of the above |

### HTTP surface

| Route | Purpose | Success | Main errors |
|---|---|---|---|
| `POST /requests` `{location, local_time, offset?, zone?, note?}` | create | 201 request | 400, 401, 403, 404 (location not in tenant), 422 `ambiguous_local_time` / `nonexistent_local_time` / `zone_mismatch` / `offset_mismatch` |
| `GET /requests/:id`, `GET /requests` | read / list (scoped) | 200 | 401, 403, 404 |
| `POST /requests/:id/clarify` `{offset}` | resolve ambiguity | 200 | 403, 404, 409 `already_resolved`, 422 `offset_mismatch` |
| `POST /requests/:id/approve` \| `/reject` | decide | 200 `{request, repeated}` | 403, 404, 409 `not_pending` / `time_unresolved` |
| `GET /notifications?request=:id` | delivery status (scoped) | 200 | 401, 403 |
| `POST /notifications/:id/retry` | re-attempt one delivery | 200 (a row already `sent` returns 200 with no new delivery, see §6) | 401, 403, 404 |
| `PUT /me/notification-destination` `{enabled}` | **demo control**: a user turns their own stub destination on/off | 200 | 401 |

## 5. Request state machine

```
             create (time resolved)            approve (authorized, time resolved)
  (none) ───────────────────────────► pending ───────────────────────────────────► approved
             create (ambiguous) → 422     │  ▲ clarify (offset)                        (terminal)
             seeded A-101 loads as        │  └── time_status: needs_clarification → resolved
             pending + needs_clarification│ reject (authorized; allowed even if time unresolved)
                                          └──────────────────────────────────────────► rejected
                                                                                       (terminal)
```

| Current state | Action | Result |
|---|---|---|
| pending, time resolved | approve | → approved; enqueue `status_update` to requester |
| pending, needs_clarification | approve | 409 `time_unresolved`; no change |
| pending (any time state) | reject | → rejected; enqueue `status_update` |
| approved | approve again (same decision) | **200 `{repeated: true}`**; no state change, no new outbox rows, audit event recorded |
| rejected | reject again | same as above |
| approved | reject (or rejected → approve) | 409 `not_pending`; no change |
| pending, needs_clarification | clarify with valid candidate offset | time resolved; enqueue `approval_needed` |
| pending, resolved | clarify with the same offset | 200 no-op |
| pending, resolved | clarify with a different offset | 409 `already_resolved` |

Order of checks in `decide`: identity → tenant-scoped load (404) → authz role + location (403) → state (409) → time (409) → write. Authorization is checked before state so a 409 never tells an unauthorized caller anything about a request's status.

Concurrency: every request has a `version`. `update` compares the expected version and fails with 409 `conflict` if it changed. In this single-process Node slice each handler runs synchronously, so this never fires in practice; it is there so the contract survives a move to a real database.

## 6. Notifications: no duplicates, visible failures, safe retry

**Transactional outbox.** The state change and its outbox rows are written in one `store.atomically(fn)` call. Delivery happens **after** commit, by the dispatcher. A delivery failure can never roll back or repeat a state change.

**Events and recipients**

| Event | When | Recipients | Payload (minimum) |
|---|---|---|---|
| `approval_needed` | request becomes decidable (created with resolved time, or clarified) | users with `role = manager`, same `tenant`, request `location` ∈ their `locations` | `request_id`, `location`, `local_time` + zone, `event` |
| `status_update` | approved or rejected | the requester only | `request_id`, `location`, `status` |

No notes, guest details, other recipients' ids or config values are put in payloads. `legacy_alert_targets` from the seed is **not used**: it contains `manager-b` (tenant B) and is not location-aware, so using it would leak tenant A requests to another client. A shared alerts channel is rejected for the same reason.

**Idempotency.** Each row has `key = <request_id>:<event>:<recipient>`; `insertIfAbsent` ignores a duplicate key. So a repeated approval produces no new rows even if the `repeated` short-circuit in §5 were bypassed — two independent guards.

**Delivery and retry**
- `deliver(row)`: calls the transport. Success → `sent`. Failure → `failed`, `attempts += 1`, `last_error = 'destination_disabled'` (or other code). The failure is visible through `GET /notifications?request=:id` and is written to the log as an event without the payload.
- `POST /notifications/:id/retry` re-attempts **that row only**. It never calls `requests.decide`. Retrying a `sent` row returns 200 with no new delivery.
- On startup, `dispatchPending` re-attempts rows left in `pending` (crash recovery). Failed rows are retried only on request in this slice; a production version would add capped exponential backoff.

**Demo cases from the seed**
- `manager-a2` has `notification_enabled: false`. Creating a resolved request at A2 gives a **failed** `approval_needed` row for `manager-a2`. After `PUT /me/notification-destination {enabled:true}` as `manager-a2`, a retry sends it; the request is still `pending` throughout.
- A failed `status_update` (requester's destination turned off) leaves the request `approved`; retry sends it and the approval is not repeated.

## 7. Time zones

- **Stored:** the local wall time as entered, the location's IANA `zone`, the chosen UTC `offset`, and the absolute `utc` instant (ISO 8601, `Z`). Displayed in the location's zone with its offset.
- **Zone source:** the location register. If the body sends `zone`, it must equal the location's zone, else 422 `zone_mismatch`. The sales note "all venues are in India; use IST everywhere" contradicts the register (A2 = `America/New_York`, A3 = `Europe/London`); the register wins.
- **Resolution algorithm** (no library): take the zone's offsets around the date (via `Intl.DateTimeFormat` with `timeZoneName: 'longOffset'`), build a candidate UTC instant for each distinct offset, and keep the candidates whose formatted local time in that zone equals the input.
  - 1 candidate → resolved.
  - 2 candidates → **ambiguous** (clocks went back). Create → 422 `ambiguous_local_time` with both candidates; the client resubmits with `offset`. An existing request → `needs_clarification`, approval blocked.
  - 0 candidates → **nonexistent** (clocks went forward) → 422 `nonexistent_local_time`.
  - A supplied `offset` must equal one of the valid candidates, else 422 `offset_mismatch`. There is **no default offset**.
- **A-101:** `2026-11-01 01:30` at A2 (`America/New_York`). US daylight saving ends at 02:00 that morning, so 01:30 happens twice: `-04:00` (EDT, `2026-11-01T05:30Z`) and `-05:00` (EST, `2026-11-01T06:30Z`). It loads as `needs_clarification`; nobody guesses.
- The server never depends on the host time zone. Tests run with `TZ=Pacific/Chatham` to prove it.

## 8. Config and secrets

- **Source:** environment variables (`API_KEY`, `NOTIFICATION_MODE`). The seed's `config` block is used only as local demo defaults and is treated as an **inert test fixture**. `.env` is git-ignored; `.env.example` lists names only, never values.
- **Containment:** `loadConfig` wraps secret-like values in a `Secret` object whose `toString`, `toJSON` and `util.inspect` all return `[redacted]`. Only the code that would use the credential calls `secret.reveal()`; in this slice nothing does.
- **Logs:** the logger redacts any field whose name matches `/key|token|secret|password|authorization/i` and never logs request bodies or notification payloads.
- **Screens and responses:** no endpoint returns config. Error messages never interpolate config values.
- **Fail closed:** `NOTIFICATION_MODE` must be `local_stub`; any other value stops startup, since no real transport exists.
- **Proof:** a test boots the app, runs the full flow, and asserts the marker `<seed config.API_KEY value>` appears in no log line, HTTP response or notification row. `scripts/secret-scan.sh` greps staged files for credential patterns before commit. The marker is allowed only in `fixtures/` and in that one test.

## 9. Failure modes

| Part | Failure | Behaviour | Why this choice |
|---|---|---|---|
| Identity | Header missing / unknown user | 401, nothing happens | No anonymous actions |
| Identity | User has no role | 403 `missing_role` on every action | Default deny |
| Authz | Bug or missing rule | Default deny; tenant filter in the store still blocks cross-tenant access | Two independent layers |
| Store | Version conflict | 409 `conflict`, caller retries | No lost updates |
| Store | Process crash (in-memory) | State lost; on restart, seed reloads. A real store would persist outbox + requests in one transaction and `dispatchPending` resumes | Accepted for a local slice, documented |
| Time | Ambiguous / nonexistent local time | 422 or `needs_clarification`; approval blocked | Never guess around DST |
| Time | Host missing time-zone data | Startup self-check resolves every zone in the register; refuses to start if any fails | Fail at boot, not mid-request |
| Notify | Destination disabled / transport error | Row `failed` with reason, visible via API and log; request state unchanged; manual retry | Delivery must not undo or repeat decisions |
| Notify | No eligible recipient for a location | Warning event `no_recipient` logged and visible on the request | Silent loss is worse than a loud gap |
| Notify | Repeated action / repeated retry | No new rows (idempotency key); retry of `sent` row is a no-op | No duplicate messages |
| Config | Missing / invalid mode | Refuse to start | Fail closed |
| API | Malformed JSON / forbidden field | 400 with code | Loud errors |

## 10. Backlog decisions (summary; full reasoning in `5-decisions/DECISIONS.md`)

| Backlog note | Decision |
|---|---|
| "One shared overview for everyone" | Ask which role should see it. Interim: `overview.read` denied for all; managers see their own locations. |
| "All venues in India; use IST" | Contradicts the location register; register wins. |
| "Remove manager checks from the approve link; one shared alerts channel" | Rejected. Safe alternative for the demo: a one-line identity switch (`X-Demo-User`) and a per-location delivery log view, with all checks still on. |
| "Scrape competitor menus; outbound promo texts" | Out of scope; no outbound network calls in this codebase. |
| A-101 at 01:30 with no offset | Ask which 01:30 (EDT or EST). Held as `needs_clarification` until answered. |

## 11. Repo structure, ownership, agent rules

See `REPO-STRUCTURE.md` (folders and owners) and `AGENT-RULES.md` (the rules file every agent works under; copied into the build repo as `CLAUDE.md`).

## 12. Waitlist and closures

Contracts fixed by wave 0 (`wp-15-16-w0`) so the waitlist and closures packages can be built in their own folders (`src/waitlist/`, `src/closures/`) without touching shared files. Until they land, every service function below answers `501 not_implemented`, and `closures.assertOpen` is a no-op.

### Roles

`owner` is a tenant-wide role: allowed at **any location of its own tenant**, whatever its `locations[]` says. Like every role it comes only from the store record (§3.1); a resource from another tenant is still 404. The demo overlay adds `owner-a` (tenant A, `["A1","A2","A3"]`). `owner` has no request or notification rights, so it gets no approval alerts; `overview.read` stays `needs_clarification` for owners too.

| Action | staff | manager | owner | no role |
|---|---|---|---|---|
| `waitlist.add` at location L | if L ∈ own locations | if L ∈ own locations | any L in own tenant | deny |
| `waitlist.read` at L | if L ∈ own locations | if L ∈ own locations | any L in own tenant | deny |
| `waitlist.update` (seat / left) at L | if L ∈ own locations | if L ∈ own locations | any L in own tenant | deny |
| `closure.create` at L | **deny** (`role_not_allowed`) | if L ∈ own locations | any L in own tenant | deny |
| `closure.read` at L | if L ∈ own locations | if L ∈ own locations | any L in own tenant | deny |
| every §3.3 action | as §3.3 | as §3.3 | deny (`role_not_allowed`), except `overview.read` → `needs_clarification` | deny |

Evaluation order is unchanged (§3.3): `missing_role` → `unknown_action` → `wrong_tenant` → role → location. The resource for these actions is `{tenant: location.tenant, location: location.id}` from the location register (for an entry, the entry's own `tenant`/`location`). An unknown location id is authorized as `{}` → 404, as in `requests.create`. A resource with no location is denied `wrong_location`, for owners too.

### Store

| Repo | Functions |
|---|---|
| `waitlist` | `insert(t, entry)` → row with store-assigned `seq` (monotonically increasing, arrival order) and `version: 1`, `id` generated as `W-<n>` if absent; `get(t, id)` → row or `null`; `list(t, filter)` sorted by `seq` ascending; `update(t, id, expectedVersion, patch)` → stale version `409 conflict`, missing / other tenant `404 not_found`; the patch may not change `id`, `tenant`, `location`, `seq` or `version` |
| `closures` | `insertIfAbsent(t, row)` keyed by `${location}:${date}` → `{row, inserted}` (a duplicate returns the existing row with `inserted: false`); `list(t, filter)` |

Both take `tenantId` first, return `null` / `[]` for another tenant's rows, hand out copies, and are covered by `atomically()` snapshot/restore.

### HTTP surface

Bodies go through the same parser as every route: a body containing `id`, `tenant`, `requester`, `status`, `decided_by` or `role` is `400 field_not_allowed`.

| Route | Service | Success | Main errors |
|---|---|---|---|
| `POST /locations/:id/waitlist` | `waitlist.add(store, actor, locationId, body)` → entry | `201 {entry}` | 400 `invalid_body` / `field_not_allowed`, 401, 403, 404 `not_found` |
| `GET /locations/:id/waitlist` | `waitlist.list(store, actor, locationId)` → entries in `seq` order | `200 {waitlist: [...]}` | 401, 403, 404 |
| `POST /waitlist/:id/seated` | `waitlist.mark(store, actor, entryId, 'seated')` → `{entry}` | `200 {entry}` | 401, 403, 404, 409 `not_waiting`, 409 `conflict` |
| `POST /waitlist/:id/left` | `waitlist.mark(store, actor, entryId, 'left')` → `{entry}` | `200 {entry}` | 401, 403, 404, 409 `not_waiting`, 409 `conflict` |
| `POST /locations/:id/closures` | `closures.add(store, actor, locationId, body)` → closure row | `201 {closure}` | 400 `invalid_date`, 401, 403, 404 |
| `GET /locations/:id/closures` | `closures.list(store, actor, locationId)` → rows | `200 {closures: [...]}` | 401, 403, 404 |
| `POST /requests` (existing) | `requests.create` calls `closures.assertOpen(store, location, resolvedTime)` right after the local time resolves | unchanged | adds **422 `location_closed`** when the location is closed on that local date |

`assertOpen` receives the location register row and the resolved time `{kind:'resolved', utc, offset}`. The closed-day test must use the **local** date of `utc` in `location.zone` (for example the date part of `time.formatForZone(utc, location.zone)`), never the UTC date: `2026-12-24 23:30` at A2 is `2026-12-25T04:30Z`. It returns `undefined` when open.

### Privacy

Guest names (and any other guest detail on a waitlist entry) are **never logged**: audit events carry ids, actions and results only, as in §8. They are also never put in notification payloads.
