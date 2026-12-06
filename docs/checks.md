# Evidence — Part 3 thin slice

> **Fill in from your own run.** Every "Actual" cell must be pasted from real output. Leave "Executed?" as `no` for anything you did not run. Reviewers re-run these commands.

Build repo: `3-build/ember-front-desk/` (or `3-build/submission.bundle`: `git clone submission.bundle ember-front-desk`).

## Setup for the commands below

```bash
cd ember-front-desk
npm test                                   # full suite
DEMO_OVERLAY=1 npm start &                 # http://127.0.0.1:3000 ; overlay adds norole-a only
api() { curl -s -w '\nHTTP %{http_code}\n' -X "$2" "http://127.0.0.1:3000$3" \
          -H "x-demo-user: $1" -H 'content-type: application/json' ${4:+-d "$4"}; }
newid() { curl -s -X POST http://127.0.0.1:3000/requests -H "x-demo-user: $1" \
          -H 'content-type: application/json' -d "$2" | node -pe 'JSON.parse(require("fs").readFileSync(0)).id'; }
```

Each check also exists as an automated test in `test/checks/*.test.js` (run: `node --test test/checks/*.test.js`).

## Checks

| # | Check | Command | Expected | Actual | Executed? |
|---|---|---|---|---|---|
| 1 | Successful path, create → notification | `ID=$(newid staff-a '{"location":"A1","local_time":"2026-11-20 19:00"}')`<br>`api manager-a1 POST /requests/$ID/approve`<br>`api manager-a1 GET "/notifications?request=$ID"` | create: 201 `pending`, `utc` `2026-11-20T13:30:00.000Z`, zone `Asia/Kolkata`; approve: 200 `approved`, `repeated:false`; notifications: `approval_needed→manager-a1 sent`, `status_update→staff-a sent`, nothing else | _paste_ | no |
| 2a | Cross-tenant read denied | `api manager-b GET /requests/A-101`<br>`api manager-b GET /requests` | 404; list contains no tenant A request | _paste_ | no |
| 2b | Cross-tenant write denied | `api manager-b POST /requests/A-101/approve`<br>`api manager-b POST /requests '{"location":"A1","local_time":"2026-11-20 19:00"}'`<br>`api staff-a POST /requests '{"location":"A1","local_time":"2026-11-20 19:00","tenant":"B"}'` | 404; 404; 400 `field_not_allowed` | _paste_ | no |
| 2c | Cross-tenant notification denied | `api manager-b GET "/notifications?request=A-101"`<br>`api manager-b POST /notifications/<id of a tenant A row>/retry`<br>`node --test test/checks/*.test.js` → test "no notification for a tenant A request is addressed to a tenant B user" | `[]`; 404; test passes | _paste_ | no |
| 3 | Staff cannot approve | `ID=$(newid staff-a '{"location":"A1","local_time":"2026-11-20 19:00"}')`<br>`api staff-a POST /requests/$ID/approve` | 403 `role_not_allowed`; request still `pending` | _paste_ | no |
| 4 | Manager cannot approve another location | `api manager-a3 POST /requests/$ID/approve` (same A1 request) | 403 `wrong_location`; still `pending` | _paste_ | no |
| 5 | Missing role denied | `api norole-a GET /requests`<br>`api norole-a POST /requests/$ID/approve`<br>`curl -s -w '\nHTTP %{http_code}\n' http://127.0.0.1:3000/requests` (no header) | 403 `missing_role`; 403 `missing_role`; 401 `unauthenticated` | _paste_ | no |
| 6 | Ambiguous local time refused until clarified | `api staff-a POST /requests '{"location":"A2","local_time":"2026-11-01 01:30"}'`<br>`api manager-a2 POST /requests/A-101/approve`<br>`api staff-a POST /requests/A-101/clarify '{"offset":"-05:00"}'`<br>`api manager-a2 POST /requests/A-101/approve` | 422 `ambiguous_local_time` with candidates `-04:00 → 2026-11-01T05:30Z` and `-05:00 → 06:30Z`; 409 `time_unresolved`; 200, `utc 2026-11-01T06:30:00.000Z`, `time_status resolved`; 200 `approved` | _paste_ | no |
| 7 | Repeated approval sends no second notification | `ID=$(newid staff-a '{"location":"A1","local_time":"2026-11-21 19:00"}')`<br>`api manager-a1 POST /requests/$ID/approve`<br>`api manager-a1 GET "/notifications?request=$ID"` (count N)<br>`api manager-a1 POST /requests/$ID/approve`<br>`api manager-a1 GET "/notifications?request=$ID"` | first approve 200 `repeated:false`; second 200 `repeated:true`; notification count unchanged (N) | _paste_ | no |
| 8a | Disabled destination → visible failure → retry after enabling, no state change repeated (approval alert) | `ID=$(newid staff-a '{"location":"A2","local_time":"2026-11-20 19:00"}')`<br>`api manager-a2 GET "/notifications?request=$ID"`<br>`api manager-a2 PUT /me/notification-destination '{"enabled":true}'`<br>`api manager-a2 POST /notifications/<row id>/retry`<br>`api manager-a2 GET /requests/$ID` | row `approval_needed→manager-a2` `failed`, `last_error destination_disabled`, `attempts 1`; 200; retry 200 → `sent`, `attempts 2`; request still `pending`, `version` unchanged | _paste_ | no |
| 8b | Same, for a status update after a decision | `api staff-a PUT /me/notification-destination '{"enabled":false}'`<br>`ID=$(newid staff-a '{"location":"A1","local_time":"2026-11-22 19:00"}')`<br>`api manager-a1 POST /requests/$ID/approve`<br>`api manager-a1 GET "/notifications?request=$ID"`<br>`api staff-a PUT /me/notification-destination '{"enabled":true}'`<br>`api manager-a1 POST /notifications/<status row id>/retry`<br>`api manager-a1 GET /requests/$ID` | approve 200 `approved` (not 502, not rolled back); `status_update→staff-a failed`; retry → `sent`; request `approved`, `decided_at` and `version` unchanged since approval | _paste_ | no |
| 9 | Config marker never leaks | `node --test test/unit/secrets/*.test.js`<br>`grep -rn INERT_PLACEHOLDER src/ test/ --include=*.js` | tests pass; grep prints nothing (tests read the value from the seed at runtime) | _paste_ | no |
| 10 | Full suite | `npm test` | all pass; paste the summary lines | _paste_ | no |

## `git log --oneline`

```
<paste output of: git log --oneline --all --graph>
```

## Notes
- Demo changes to seed data: none to `seed.json`. `fixtures/demo/overlay.json` adds `norole-a` (no role) and is loaded only with `DEMO_OVERLAY=1`. Destination toggles happen at runtime through the API.
- Anything that failed and how it was fixed: _fill in, with commit ids_.
