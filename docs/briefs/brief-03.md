# Brief 03 — WP-04 + WP-05 Identity stub and authorization policy (Agent-S)

You are building the identity stub and the authorization policy of a local booking-change service. This is security-sensitive code: a human will review every line. `CLAUDE.md` applies and wins over this brief; if they conflict, stop and say so.

## Where you work
- Branch: `agent/security/wp-04-05`, already checked out in this worktree.
- **You may write only:** `src/identity/`, `src/authz/`, `test/unit/identity/`, `test/unit/authz/` and `handoffs/wp-04-05.md`.
- Read first: `CLAUDE.md`; `docs/ARCHITECTURE.md` §3 (identity and permission model, including the matrix in §3.3); `fixtures/solution-architect/brief.md`; `fixtures/solution-architect/seed.json`; `fixtures/demo/overlay.json` (adds `norole-a`, a tenant A user with no role); `src/store/index.js`; `src/errors.js`.

## Why this matters
The client's rules: users only read or write their own tenant's records; location managers approve only their assigned locations; staff create and view their own requests but cannot approve; **tenant and role come from the authenticated test identity, never from a request body**. A previous agent read `tenant` from the body and dropped the location check from approval; both shipped with passing tests. Your tests must prove the denials, not only the successes.

## Contract

`src/identity/index.js`
```js
resolveActor(headers, store)
// headers: lower-cased header object. Reads ONLY headers['x-demo-user'].
// missing/empty → throw HttpError(401, 'unauthenticated')
// unknown user  → throw HttpError(401, 'unauthenticated')
// known user    → Object.freeze({ id, tenant, role, locations: [...] }) built from the STORE record
// role not in ['staff','manager'] (missing or unknown) → role: null
// Takes no body argument. Nothing else can influence the actor.
```

`src/authz/index.js`
```js
check(actor, action, resource)   // → { allow: boolean, reason: string }   pure function, no I/O
require(actor, action, resource) // returns undefined if allowed; otherwise throws:
                                 //   reason 'wrong_tenant' → HttpError(404, 'not_found')   (other tenants' records do not exist)
                                 //   any other reason      → HttpError(403, reason)
```
Evaluation order, first failure wins: `missing_role` (role null) → `unknown_action` → `wrong_tenant` (resource.tenant !== actor.tenant) → role rule → location/ownership rule.

| Action | Resource shape | staff | manager |
|---|---|---|---|
| `request.create` | `{tenant, location}` (the location's tenant) | location ∈ actor.locations | location ∈ actor.locations |
| `request.read`, `request.clarify` | request `{tenant, location, requester}` | `requester === actor.id` else `not_owner` | location ∈ actor.locations else `wrong_location` |
| `request.decide` | request | deny `role_not_allowed` | location ∈ actor.locations else `wrong_location` |
| `notification.read` | `{tenant, location, recipient}` | `recipient === actor.id` | location ∈ actor.locations, or recipient === actor.id |
| `notification.retry` | `{tenant, location}` | deny `role_not_allowed` | location ∈ actor.locations |
| `destination.set` | `{tenant, userId}` | `userId === actor.id` | `userId === actor.id` |
| `overview.read` | `{tenant}` | deny `needs_clarification` | deny `needs_clarification` |

Reasons used: `missing_role`, `unknown_action`, `wrong_tenant`, `role_not_allowed`, `wrong_location`, `not_owner`, `needs_clarification`. Default is deny.

## Acceptance tests (write first; names must match)

`test/unit/identity/identity.test.js`
| Test name | Expected |
|---|---|
| `no header is 401` | throws 401 |
| `unknown user is 401` | `x-demo-user: nobody` → 401 |
| `actor comes from the store record` | `staff-a` → `{id:'staff-a', tenant:'A', role:'staff', locations:['A1','A2']}`, frozen |
| `other headers cannot change tenant or role` | headers also containing `x-tenant: B`, `x-role: manager` → actor unchanged |
| `user without a role gets role null` | `norole-a` (overlay) → `role: null` |

`test/unit/authz/matrix.test.js`: **table-driven**. Build the expected table once from §3.3 and assert `check` for every seed user + `norole-a`, every action, and a resource at every location A1, A2, A3, B1 (requests owned by `staff-a` and by someone else). Print the failing row in the assertion message. Plus these named cases:

| Test name | Expected |
|---|---|
| `staff cannot approve` | `staff-a`, `request.decide`, A1 request → deny `role_not_allowed`; `require` throws 403 |
| `manager cannot approve another location` | `manager-a3` on an A1 request → deny `wrong_location`; 403 |
| `manager approves own location` | `manager-a1` on A1 request → allow |
| `other tenant is not found` | `manager-b` on any A request, any action → `require` throws **404** |
| `missing role denies everything` | `norole-a`, every action → deny `missing_role`, 403 |
| `staff reads only own requests` | `staff-a` reading a request by another A user at A1 → deny `not_owner` |
| `overview is denied pending client answer` | every user → deny `needs_clarification` |
| `unknown action is denied` | `request.delete` → deny |
| `resource tenant is what counts, not ids` | request `{id:'A-1', tenant:'B', …}` checked by `manager-a1` → 404 (id prefix ignored) |

## Out of scope
Routes, request storage, notifications, real authentication. Do not add an "admin", "owner" or "group" role, and do not grant `overview.read` to anyone. If you think a rule in the matrix is wrong, do not change it.

## Done
- All tests pass with `npm test`. `git diff --name-only main...HEAD` lists only your four folders and your handoff file.
- Commits `wp-04: …` / `wp-05: …`, small.
- `handoffs/wp-04-05.md`: what you built, the commands you ran with results, the full matrix as a table (generated by your test), and any rule you found unclear.

## Stop and ask if
- the matrix above contradicts `brief.md` or `ARCHITECTURE.md` anywhere;
- a resource you need is missing a field (`tenant`, `location`, `requester`, `recipient`).
