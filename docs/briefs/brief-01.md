# Brief 01 — WP-06 Time resolution (Agent-T)

You are building the time module of a local booking-change service. Work only on what this brief asks. `CLAUDE.md` (the agent rules) applies and wins over this brief if they conflict; if they do, stop and say so.

## Where you work
- Branch: `agent/time/wp-06`, already checked out in this worktree. Do not switch branches.
- **You may write only:** `src/time/`, `test/unit/time/` and `handoffs/wp-06.md`.
- Read first: `CLAUDE.md`, `docs/ARCHITECTURE.md` §7 (time zones) and §4 (the `time` row), `fixtures/solution-architect/brief.md` (the client's time rule), `fixtures/solution-architect/seed.json` (`locations`).

## Why this matters
The restaurant group has locations in `Asia/Kolkata` (A1), `America/New_York` (A2) and `Europe/London` (A3). Staff type booking times as local wall-clock times. Around daylight-saving changes a local time can happen twice (clocks go back) or not at all (clocks go forward). The client's rule: store an absolute instant plus the named IANA zone, and **refuse ambiguous local times instead of guessing**. A previous agent added a default offset of `+05:30`; that put every New York booking 10.5 hours wrong. There is no default offset in this module, ever.

## Contract (implement exactly; export from `src/time/index.js`)

```js
export function resolveLocalTime(localTime, zone, offset) {}
export function formatForZone(utcIso, zone) {}
export function checkZones(zones) {}
```

`resolveLocalTime(localTime, zone, offset)`
- `localTime`: `'YYYY-MM-DD HH:mm'` (a `T` instead of the space is accepted).
- `zone`: IANA zone name, e.g. `'America/New_York'`.
- `offset`: `'+HH:MM'` or `'-HH:MM'`, or `'Z'` meaning `'+00:00'`. `null` or `undefined` means "not supplied".
- Returns exactly one of:
  - `{ kind: 'resolved', utc, offset }`, where `utc` is ISO ending in `Z` and `offset` is `'+HH:MM'`
  - `{ kind: 'ambiguous', candidates: [{ offset, utc }, { offset, utc }] }`, sorted by `utc` ascending
  - `{ kind: 'nonexistent' }`
  - `{ kind: 'offset_mismatch', candidates: [{ offset, utc }] }`: the supplied offset is not valid at that time; lists the valid ones (may be empty)
  - `{ kind: 'invalid', reason }`, where `reason` is `'bad_local_time'`, `'bad_offset'` or `'unknown_zone'`
- Never throws. Never depends on the host time zone.

`formatForZone('2026-11-01T06:30:00.000Z', 'America/New_York')` → `'2026-11-01 01:30 (UTC-05:00, America/New_York)'`

`checkZones(zones)`: throws an `Error` naming every zone that `Intl` cannot resolve. Used at startup.

Method: use only `Intl.DateTimeFormat` with `timeZone` (no libraries). Compute the zone's offset at instants around the given date (a day before and after is enough for real zones), build one candidate UTC instant per distinct offset, and keep the candidates whose local time in that zone formats back to exactly the input. 1 → resolved, 2 → ambiguous, 0 → nonexistent. With an offset supplied: resolved only if it equals one of the valid candidates' offsets.

## Acceptance tests (write these first, in `test/unit/time/time.test.js`; names must match)

| Test name | Input | Expected |
|---|---|---|
| `kolkata ordinary time` | `2026-11-03 19:00`, `Asia/Kolkata` | resolved, `2026-11-03T13:30:00.000Z`, `+05:30` |
| `new york ordinary time uses EST not IST` | `2026-11-03 19:00`, `America/New_York` | resolved, `2026-11-04T00:00:00.000Z`, `-05:00` |
| `london ordinary time` | `2026-11-03 19:00`, `Europe/London` | resolved, `2026-11-03T19:00:00.000Z`, `+00:00` |
| `A-101 is ambiguous with both candidates` | `2026-11-01 01:30`, `America/New_York` | ambiguous, candidates `[{-04:00, 2026-11-01T05:30:00.000Z}, {-05:00, 2026-11-01T06:30:00.000Z}]` |
| `A-101 resolved by explicit offset` | same, offset `-05:00` | resolved, `2026-11-01T06:30:00.000Z` |
| `london autumn overlap is ambiguous` | `2026-10-25 01:30`, `Europe/London` | ambiguous, `+01:00`→`00:30Z`, `+00:00`→`01:30Z` |
| `new york spring gap is nonexistent` | `2026-03-08 02:30`, `America/New_York` | nonexistent |
| `london spring gap is nonexistent` | `2026-03-29 01:30`, `Europe/London` | nonexistent |
| `IST offset for a new york booking is a mismatch` | `2026-11-03 19:00`, `America/New_York`, `+05:30` | offset_mismatch, candidates `[{-05:00, 2026-11-04T00:00:00.000Z}]` |
| `no default offset` | any resolved case called with `undefined` and with `null` | same result both ways; never `+05:30` unless the zone is Kolkata |
| `invalid inputs` | `2026-02-30 10:00`; `2026-11-03 25:00`; `tomorrow`; offset `+5:30`; zone `Mars/Base` | invalid with the matching reason |
| `host time zone does not matter` | run the whole file with `TZ=Pacific/Chatham` (`npm run test:tz`) | all tests pass |
| `whole-year sweep` | every 30-minute local slot in 2026 for each of the three zones | resolved for every slot except exactly these 8: New York `2026-03-08 02:00`, `02:30` (nonexistent) and `2026-11-01 01:00`, `01:30` (ambiguous); London `2026-03-29 01:00`, `01:30` (nonexistent) and `2026-10-25 01:00`, `01:30` (ambiguous). Kolkata: none. |
| `formatForZone` | `2026-11-01T06:30:00.000Z`, New York | `2026-11-01 01:30 (UTC-05:00, America/New_York)` |
| `checkZones` | `['Asia/Kolkata','America/New_York','Europe/London']` ok; `['Mars/Base']` throws mentioning `Mars/Base` | — |

## Out of scope
HTTP, requests, storage, notifications, clarification flow (WP-08 uses your function later). Do not add a "default zone" or "default offset" of any kind.

## Done
- All tests above pass with `npm test`, and with `TZ=Pacific/Chatham node --test test/unit/time/`.
- `git diff --name-only main...HEAD` lists only files under `src/time/`, `test/unit/time/` and `handoffs/wp-06.md`.
- Small commits, messages `wp-06: …`.
- `handoffs/wp-06.md`: what you built, exact commands you ran and their output summary, anything you were unsure of.

## Stop and ask (write it in `handoffs/wp-06.md` and end) if
- the contract above cannot express a case you found;
- you think a test's expected value is wrong. Show your evidence; do not change the expectation yourself.
