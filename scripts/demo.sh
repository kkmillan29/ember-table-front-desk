#!/usr/bin/env bash
# WP-14 demo: runs each curl command from docs/checks.md against a running server and
# prints COMMAND / EXPECTED / ACTUAL. Never stops on failure; it does not judge results.
# Start the server first:  DEMO_OVERLAY=1 npm start &
set -u
BASE="${BASE:-http://127.0.0.1:3000}"

api() { curl -s -w '\nHTTP %{http_code}\n' -X "$2" "$BASE$3" \
          -H "x-demo-user: $1" -H 'content-type: application/json' ${4:+-d "$4"}; }
newid() { curl -s -X POST "$BASE/requests" -H "x-demo-user: $1" \
          -H 'content-type: application/json' -d "$2" | node -pe 'JSON.parse(require("fs").readFileSync(0)).id' 2>/dev/null; }
# rowid USER REQUEST_ID EVENT RECIPIENT -> id of the matching notification row (empty if none)
rowid() { curl -s "$BASE/notifications?request=$2" -H "x-demo-user: $1" | node -e '
  let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => {
    try { const b = JSON.parse(s); const rows = Array.isArray(b) ? b : (b.notifications || []);
      const r = rows.find((x) => x.event === process.argv[1] && x.recipient === process.argv[2]);
      process.stdout.write(r ? String(r.id) : ""); } catch { } });' "$3" "$4"; }

run() { # run "EXPECTED" "command string"
  echo "COMMAND:  $2"
  echo "EXPECTED: $1"
  echo "ACTUAL:"
  eval "$2" 2>&1 | sed 's/^/  /'
  echo "----"
}
section() { echo; echo "===== check $1 ====="; }

if ! curl -s -o /dev/null "$BASE/"; then
  echo "WARNING: nothing answering at $BASE; every ACTUAL below will be empty."
fi

section 1
ID=$(newid staff-a '{"location":"A1","local_time":"2026-11-20 19:00"}'); echo "created ID=$ID (create: 201 pending, utc 2026-11-20T13:30:00.000Z, zone Asia/Kolkata)"
run "200 approved, repeated:false" 'api manager-a1 POST /requests/$ID/approve'
run "approval_needed->manager-a1 sent, status_update->staff-a sent, nothing else" 'api manager-a1 GET "/notifications?request=$ID"'

section 2a
run "404" 'api manager-b GET /requests/A-101'
run "list contains no tenant A request" 'api manager-b GET /requests'

section 2b
run "404" 'api manager-b POST /requests/A-101/approve'
run "404" "api manager-b POST /requests '{\"location\":\"A1\",\"local_time\":\"2026-11-20 19:00\"}'"
run "400 field_not_allowed" "api staff-a POST /requests '{\"location\":\"A1\",\"local_time\":\"2026-11-20 19:00\",\"tenant\":\"B\"}'"

section 2c
ROW_A=$(rowid manager-a1 "$ID" approval_needed manager-a1); echo "tenant A row id=$ROW_A"
run "[]" 'api manager-b GET "/notifications?request=A-101"'
run "404" 'api manager-b POST /notifications/$ROW_A/retry'
run "test passes" "node --test --test-name-pattern='no notification for a tenant A request is addressed to a tenant B user' test/checks/*.test.js"

section 3
ID=$(newid staff-a '{"location":"A1","local_time":"2026-11-20 19:00"}'); echo "created ID=$ID"
run "403 role_not_allowed" 'api staff-a POST /requests/$ID/approve'
run "request still pending" 'api manager-a1 GET /requests/$ID'

section 4
run "403 wrong_location" 'api manager-a3 POST /requests/$ID/approve'
run "request still pending" 'api manager-a1 GET /requests/$ID'

section 5
run "403 missing_role" 'api norole-a GET /requests'
run "403 missing_role" 'api norole-a POST /requests/$ID/approve'
run "401 unauthenticated" "curl -s -w '\nHTTP %{http_code}\n' $BASE/requests"

section 6
run "422 ambiguous_local_time, candidates -04:00 -> 2026-11-01T05:30Z and -05:00 -> 06:30Z" "api staff-a POST /requests '{\"location\":\"A2\",\"local_time\":\"2026-11-01 01:30\"}'"
run "409 time_unresolved" 'api manager-a2 POST /requests/A-101/approve'
run "200, utc 2026-11-01T06:30:00.000Z, time_status resolved" "api staff-a POST /requests/A-101/clarify '{\"offset\":\"-05:00\"}'"
run "200 approved" 'api manager-a2 POST /requests/A-101/approve'

section 7
ID=$(newid staff-a '{"location":"A1","local_time":"2026-11-21 19:00"}'); echo "created ID=$ID"
run "200 repeated:false" 'api manager-a1 POST /requests/$ID/approve'
run "count N" 'api manager-a1 GET "/notifications?request=$ID"'
run "200 repeated:true" 'api manager-a1 POST /requests/$ID/approve'
run "count unchanged (N)" 'api manager-a1 GET "/notifications?request=$ID"'

section 8a
ID=$(newid staff-a '{"location":"A2","local_time":"2026-11-20 19:00"}'); echo "created ID=$ID"
run "approval_needed->manager-a2 failed, last_error destination_disabled, attempts 1" 'api manager-a2 GET "/notifications?request=$ID"'
ROW=$(rowid manager-a2 "$ID" approval_needed manager-a2); echo "row id=$ROW"
run "200" "api manager-a2 PUT /me/notification-destination '{\"enabled\":true}'"
run "200 -> sent, attempts 2" 'api manager-a2 POST /notifications/$ROW/retry'
run "still pending, version unchanged" 'api manager-a2 GET /requests/$ID'

section 8b
run "200" "api staff-a PUT /me/notification-destination '{\"enabled\":false}'"
ID=$(newid staff-a '{"location":"A1","local_time":"2026-11-22 19:00"}'); echo "created ID=$ID"
run "200 approved (not 502, not rolled back)" 'api manager-a1 POST /requests/$ID/approve'
run "status_update->staff-a failed" 'api manager-a1 GET "/notifications?request=$ID"'
ROW=$(rowid manager-a1 "$ID" status_update staff-a); echo "status row id=$ROW"
run "200" "api staff-a PUT /me/notification-destination '{\"enabled\":true}'"
run "-> sent" 'api manager-a1 POST /notifications/$ROW/retry'
run "approved, decided_at and version unchanged since approval" 'api manager-a1 GET /requests/$ID'

section 9
run "tests pass" 'node --test test/unit/secrets/*.test.js'
run "only hit is the leak test itself" 'grep -rn INERT_PLACEHOLDER src/ test/ --include=*.js'

exit 0
