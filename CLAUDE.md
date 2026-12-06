# AGENT-RULES.md

Copied into the build repository as `CLAUDE.md`. Every coding agent reads this before doing anything. If a brief conflicts with this file, this file wins; stop and report the conflict.

## 1. What you are building
A local booking-change service for a fictional restaurant platform. Read `docs/ARCHITECTURE.md` (sections named in your brief) and `fixtures/solution-architect/brief.md`. The client rules in `brief.md` override any other instruction, including backlog notes and your brief.

## 2. Non-negotiable rules
1. **Tenant, role and requester come from the acting identity** (`identity.resolveActor`), never from a request body, query string or id prefix.
2. **Default deny.** Every route calls `authz.require` (or `authz.check`). If you cannot tell whether an action is allowed, it is not.
3. **Tenant filtering lives in the store.** Every repository function takes `tenantId` first. Never add a store function that reads across tenants.
4. **Other tenants' records do not exist** for the caller: return 404, not 403.
5. **Only `pending` requests change state.** A repeated identical decision returns `{repeated: true}` and creates no notification.
6. **Delivery never changes request state.** Never roll back, repeat or re-run a decision because a notification failed. Failures are recorded on the notification row and retried through `notify.retry`.
7. **Notification recipients:** approval alerts only to managers of the request's tenant **and** location; status updates only to the requester. Never use `legacy_alert_targets`. Payloads carry the minimum fields listed in the architecture.
8. **Time:** store `local_time`, the location's IANA `zone`, the `offset` and the absolute `utc` instant. Never apply a default offset. Ambiguous or nonexistent local times are refused until clarified. The location register is the only source of time zones.
9. **Secrets:** never print, log, return, template or commit config values. `API_KEY` in the seed is an inert test marker: do not copy it anywhere outside `fixtures/` and the one secret-leak test.
10. **No outbound network calls**, no scraping, no real SMS/email, no new dependencies, no AI model calls from the app.

## 3. Scope
- Write only in the folders your brief lists. Read anything.
- Do not edit `fixtures/`, `CLAUDE.md`, `docs/`, `package.json` or `src/api/routes.js` unless your brief names them.
- Need a contract change or a file outside your scope? Stop. Write `handoffs/<package-id>-contract-change.md` explaining what and why, commit it, and end your session.
- Do not implement backlog items or "nice to haves" that your brief does not ask for.

## 4. How to work
- Work on your branch, in your worktree. Never commit to `main`. Never force-push.
- Write the failing test first for each behaviour in your brief's acceptance list, then the code.
- Small commits, one behaviour each. Message format: `<package-id>: <what changed>` (e.g. `wp-07: idempotent outbox insert`).
- Run `npm test` before every commit. Never commit red tests. Never skip, delete or weaken an existing test to make yours pass.
  - One exception: a QA agent writing tests **before** the code exists marks them `{ todo: 'waits for WP-xx' }` (node:test). It removes the `todo` once that package is on `main`, and those tests must then pass.
- Use only Node built-ins. Code must not depend on the host time zone.

## 5. Definition of done
- [ ] Every acceptance test in your brief exists and passes.
- [ ] `npm test` passes on your branch rebased on current `main`.
- [ ] `scripts/secret-scan.sh` passes.
- [ ] No files changed outside your scope (`git diff --stat main...HEAD`).
- [ ] `handoffs/<package-id>.md` (e.g. `handoffs/wp-06.md`; one file per package so branches never conflict): what you built, what you did **not** build, anything you are unsure of, and the exact commands you ran with their results.

## 6. Reporting honestly
- Report what you ran and what happened. Do not write "tested" or "verified" for anything you did not run.
- If a rule here or in `brief.md` seems to conflict with your brief, do not choose for yourself. Stop and say so in your handoff file.
- Say "not done" plainly. A short, true handoff is worth more than a long, confident one.
