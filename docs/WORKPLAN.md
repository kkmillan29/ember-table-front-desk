# Work plan — AI front desk, built by up to 100 Claude Code agents and 3 engineers

Built against `1-architecture/ARCHITECTURE.md` (contracts §4) and `AGENT-RULES.md`. The dependency graph is in `DAG.md`; scaling from 3 to 100 agents is in `SCALING.md`; three full briefs are in `briefs/`.

## Principles

1. **Split by module, not by feature.** Each package owns one folder (`REPO-STRUCTURE.md`). Two agents never write to the same folder at the same time, so most merge conflicts cannot happen.
2. **Contracts first.** WP-00 freezes every module's interface before any parallel work starts. Agents build against the contract and fakes, not against each other's half-finished code.
3. **Builders don't grade themselves.** Acceptance tests in this plan are the minimum each builder writes. Separate QA agents write rule and end-to-end tests from the brief and the architecture, without reading the implementation first.
4. **Security-sensitive folders always get a human** (★ in `REPO-STRUCTURE.md`).

## Work packages

Size: S ≈ under 150 changed lines, M ≈ 150–400. Every package's definition of done is `AGENT-RULES.md` §5 plus the acceptance tests below.

| ID | Package | Lane / folders | Interface it provides | Depends on | Acceptance tests (must exist and pass) | Size |
|---|---|---|---|---|---|---|
| WP-00 | Contracts and skeleton | Lead + foundation agent / all `index.js` stubs, `docs/`, `errors.js`, `test/helpers.js`, `package.json`, `CLAUDE.md`, fixtures | Every module's exported names (ARCHITECTURE §4) as stubs; `HttpError`; `freshStore()` test helper | — | `test/contract/exports.test.js`: each module exports exactly the names in ARCHITECTURE §4. `npm test` runs green. First commit = fixtures only. | M |
| WP-01 | Config and `Secret` | Platform / `src/config/` | `loadConfig(env, seedConfig)`, `Secret` | WP-00 | `String(secret)`, `JSON.stringify(cfg)`, `util.inspect(cfg)` never contain the value; `NOTIFICATION_MODE` other than `local_stub` throws; env overrides seed default | S |
| WP-02 | Logger with redaction | Platform / `src/log/` | `log.info/warn/error(event, fields)`, captured `lines` for tests | WP-00 | field named `api_key`/`token`/`password` logged as `[redacted]`; a `Secret` value logged as `[redacted]`; output is one JSON object per line | S |
| WP-03 | Tenant-scoped store | Domain / `src/store/` | `createStore(seed, overlay?)`, repos (`requests`, `notifications`, `users`, `locations`), `atomically(fn)`, versioned `update` | WP-00 | `requests.get('B', 'A-101')` → `null`; no exported function reads without `tenantId`; `notifications.insertIfAbsent` with a duplicate key returns `inserted:false`; stale `expectedVersion` → conflict; `atomically` rolls back all writes if `fn` throws; seed objects are deep-copied (mutating store does not mutate the fixture) | M |
| WP-04 | Identity stub | Security ★ / `src/identity/` | `resolveActor(headers, store)` | WP-00 | no header → 401; unknown user → 401; known user → actor from store record; body/query fields have no effect; role-less user → `role: null` | S |
| WP-05 | Authorization policy | Security ★ / `src/authz/` | `check(actor, action, resource)`, `require(...)` | WP-00 | table-driven test of the full matrix (§3.3): every seed user × every action × a resource in each location of both tenants; `role: null` denied everything; `overview.read` denied for all; unknown action denied | M |
| WP-06 | Time resolution | Time / `src/time/` | `resolveLocalTime`, `formatForZone`, `checkZones` | WP-00 | see `briefs/brief-01.md` (A-101 ambiguous with both candidates; spring-forward gaps nonexistent; wrong offset → `offset_mismatch`; host `TZ` irrelevant) | M |
| WP-07 | Request service: create, read, decide | Domain / `src/requests/` (except `clarify.js`) | `create`, `get`, `list`, `decide` → `{request, repeated}` | WP-03, WP-05, WP-06, WP-10 contract | body `tenant`/`requester`/`status` → 400; staff create at own location → 201 pending; create at other tenant's location → 404; ambiguous time → 422 with candidates; staff approve → 403; manager of other location → 403; same decision twice → `repeated:true`, zero new outbox rows; opposite decision → 409; approve with unresolved time → 409; check order: 404 before 403 before 409 | M |
| WP-08 | Clarify flow | Time+Domain / `src/requests/clarify.js` | `clarify(store, actor, id, {offset})` | WP-06, WP-07 | A-101 + `-05:00` → resolved `06:30Z`, `approval_needed` enqueued once; same offset again → no-op; different offset after resolve → 409; impossible offset → 422; manager-b → 404 | S |
| WP-09 | Recipients and templates | Notify ★ / `src/notify/recipients.js`, `templates.js` | `recipientsFor(store, request, event)`, `render(event, request)` | WP-00 | A1 → `[manager-a1]`; A2 → `[manager-a2]` (even though disabled); B1 → `[manager-b]`; no tenant-B user ever returned for tenant-A request; `legacy_alert_targets` never read (grep test); status update → requester only; payload keys exactly the minimum set | S |
| WP-10 | Outbox, transport stub, retry | Notify / `src/notify/outbox.js`, `transport-stub.js`, `index.js` | `enqueue`, `deliver`, `retry`, `dispatchPending`, `setDestination` | WP-03 contract, WP-09 | see `briefs/brief-02.md` (idempotent key; disabled → `failed` visible; enable + retry → `sent`, request untouched; retry of `sent` → no new delivery) | M |
| WP-11 | HTTP API and server | Integrator / `src/api/` | `createApp(seed, env)`, routes in §4, `npm start` | WP-01..WP-10 | each route's status codes per §4 table; error body `{error, message}` never includes config; unknown route 404; malformed JSON 400 | M |
| WP-12 | Secret-leak guard | Platform / `test/unit/secrets/`, `scripts/secret-scan.sh` | pre-commit scan, leak test | WP-01, WP-02, WP-11 | full flow run; marker `INERT_PLACEHOLDER_NOT_A_CREDENTIAL` absent from every log line, response and notification row; scan fails on a planted fake key in a temp file | S |
| WP-13 | QA-A: rule and contract tests | QA agent A / `test/contract/` | black-box tests from brief + architecture | WP-00 (writes against contracts; goes green as modules land) | recipients ⊆ authz `request.read` (cross-module check); authz matrix vs. API behaviour; each client rule in `brief.md` has ≥1 named test | M |
| WP-14 | QA-B: eight required checks end to end | QA agent B / `test/checks/`, `scripts/demo.sh` | the 8 checks as HTTP tests + curl script | WP-00 (tests written first, red until WP-11) | one test per Part 3 check, named exactly as in the take-home; `demo.sh` prints command, expected, actual for each | M |
| WP-15 | Docs and demo identities | Lead / `README.md`, `fixtures/demo/overlay.json` | run instructions, demo identities, documented seed overlay | WP-11 | a new engineer can run `npm test` and `npm start` and the demo from README alone (checked by an agent that has only README) | S |

Beyond this slice, the same pattern extends to the rest of the product (the next packages a 100-agent plan adds): persistent store (SQL + migrations, replacing WP-03 behind the same contract), real auth adapter (replacing WP-04), real delivery adapters per channel (behind `transport`), per-vertical front-desk flows (real estate, professional services), admin and audit UI, observability. See `SCALING.md`.

## Mapping to the Part 3 thin slice

| Step | Who | Packages | Runs |
|---|---|---|---|
| 0 | Lead + 1 foundation agent | WP-00, WP-01, WP-02, WP-03 | sequential, ~25 min |
| 1 | **3 builder agents in parallel** | Agent-T: WP-06 (`brief-01`) · Agent-N: WP-09 + WP-10 (`brief-02`) · Agent-S: WP-04 + WP-05 (`brief-03`) | parallel, own worktrees |
| 1′ | **QA agent, in parallel with step 1** | WP-14 (+ the cross-module part of WP-13): writes the 8 checks against the HTTP contract before the code exists | parallel |
| 2 | Lead merges T, N, S; 1 integration agent | WP-07, WP-08, WP-11, WP-12 | sequential |
| 3 | QA agent re-runs; Lead fixes or re-briefs | WP-14 goes green; evidence captured | sequential |

## Merge and conflict policy

| Mechanism | Rule |
|---|---|
| Folder ownership | One package = one set of folders (`REPO-STRUCTURE.md`). A diff touching a folder outside the package's list is rejected automatically (`git diff --name-only main...HEAD` checked against the brief's list). |
| Contracts are frozen per wave | Interfaces change only through the Lead, between waves. An agent that needs a change stops and commits `handoffs/<package-id>-contract-change.md`. |
| Hotspot files have one owner | `package.json`, `src/api/routes.js`, `CODEOWNERS`: Integrator only. At scale, route registration becomes one file per module (`src/<module>/routes.js` discovered by the server) so the hotspot disappears. |
| Small, short branches | One package per branch, merged within the wave. Rebase on `main` before merge; never merge `main` into a feature branch. |
| Merge queue | Merges are serialized: rebase → `npm test` → secret scan → scope check → QA → human gate (★) → fast-forward. A failing branch is bounced back with the failing output, not fixed in place by the Integrator. |
| Conflict resolution | If a rebase conflicts, the **later** branch's agent resolves it against the merged code, re-runs all tests, and notes the resolution in its handoff file. Contract-level conflicts go to the Lead. |
| Generated or shared data | Fixtures are read-only. Test data lives with each test, built by `freshApp()`. |

## QA layers

| Layer | Who | What it checks | Gate |
|---|---|---|---|
| L0 Self-test | Each builder agent | Its brief's acceptance tests, written test-first; full `npm test`; secret scan; scope check; honest `handoffs/<package-id>.md` | Cannot open a merge request with any red |
| L1 QA-A: rules and contracts | AI agent, separate session, never wrote production code | Writes tests from `brief.md` + `ARCHITECTURE.md` only (black box), including cross-module checks: recipients vs. authz, 404-before-403, outbox idempotency under repeats | Red test blocks the merge; findings go back as a fix brief |
| L2 QA-B: adversarial review | AI agent, separate session | Reads the diff against the client rules (not the builder's description): body-supplied identity fields, deleted guards, default values (offsets, roles), logging of config, scope creep, tests that pass for the wrong reason. Runs the 8 end-to-end checks. | Writes `REVIEW.md` per merge request: findings ranked, merge/no-merge |
| L3 Human gate | Engineer 2 for ★ folders; Lead for contracts; Engineer 3 samples the rest | Reads diff + both QA reports; re-runs the denial checks by hand | Required for ★ folders and contract changes; sampled (≥1 in 5) elsewhere, 100% at the start of a project |

Two QA agents are deliberately different: QA-A never reads implementation code before writing its tests (so it can't inherit the builder's assumptions); QA-B reads the code specifically to find what tests miss. The Part 4 PR is the case for both: its own tests passed, and rule tests written from the brief failed 11 of 11.

## How the three engineers are used

| Engineer | Role | Concretely |
|---|---|---|
| Lead (me) | Architecture, contracts, briefs, client questions | Writes/approves every brief; owns `CLAUDE.md`; decides contract changes; answers "stop and ask" escalations; final say on ★ merges |
| Engineer 1 — Integrator / merge captain | Keeps `main` green | Runs the merge queue, owns hotspot files, bounces failing branches, watches throughput and agent stalls |
| Engineer 2 — Security and correctness reviewer | Human gate for ★ | Reviews authz, identity, recipients, time; re-runs denial checks; writes fix briefs for security findings |
| Engineer 3 — QA and agent operations | Runs QA-A/QA-B | Maintains QA prompts and the check suite, samples non-★ merges, keeps evidence (commands, outputs, logs), tunes briefs when agents misread them |

Humans spend their time on contracts, briefs, review of ★ code and evidence — the places where a confident wrong answer is expensive. They do not write routine module code.
