#!/usr/bin/env bash
# Reproducible HTTP + database evidence for J1, J2, J3, validation, persistence and security.
# Run from the project root with a freshly seeded database:  npm run seed && bash evidence/tools/capture_http.sh
# Needs: bash, curl, node. Starts/stops its own server on PORT (default 3000).
set -u
cd "$(dirname "$0")/../.."
PORT="${PORT:-3000}"; BASE="http://localhost:$PORT"
DEMO_PASSWORD="$(grep '^DEMO_PASSWORD=' .env | cut -d= -f2-)"
OUT=evidence; mkdir -p $OUT/02-http $OUT/03-data $OUT/05-security
JAR_OP=$(mktemp); JAR_ENG=$(mktemp); JAR_OP2=$(mktemp)
SERVER_LOG=$OUT/03-data/server-access-log.txt; : > "$SERVER_LOG"

start_server() { node server/index.js >> "$SERVER_LOG" 2>&1 & SERVER_PID=$!; for i in $(seq 1 50); do curl -s "$BASE/api/health" >/dev/null && return; sleep 0.1; done; }
stop_server() { kill "$SERVER_PID" 2>/dev/null; wait "$SERVER_PID" 2>/dev/null; }
q() { node scripts/db-query.js "$1"; }
# req FILE METHOD PATH [JAR] [JSON] — prints the request line/body and the full response (headers + body)
req() {
  local file=$1 method=$2 path=$3 jar=${4:-} body=${5:-}
  {
    echo "### $method $path   ($(date -u +%FT%TZ))"
    if [ -n "$jar" ]; then echo "# logged in as: ${WHO[$jar]}"; else echo "# no session cookie"; fi
    [ -n "$body" ] && echo "# request body: $body"
    local args=(-s -i -X "$method" "$BASE$path")
    [ -n "$jar" ] && args+=(-b "$jar" -c "$jar")
    if [ -n "$body" ]; then args+=(-H 'Content-Type: application/json' --data "$body");
    elif [ "$method" != GET ]; then args+=(-H 'Content-Type: application/json'); fi
    curl "${args[@]}" | sed -E 's/(Set-Cookie: twinops\.sid=)[^;]+/\1<redacted>/I'
    echo; echo
  } >> "$file"
}
login() { curl -s -c "$1" -H 'Content-Type: application/json' -d "{\"username\":\"$2\",\"password\":\"$DEMO_PASSWORD\"}" "$BASE/api/auth/login" >/dev/null; }

rm -f $OUT/02-http/*.txt $OUT/03-data/*.txt $OUT/05-security/*.txt
start_server
login "$JAR_OP" sara.op; login "$JAR_OP2" youssef.op; login "$JAR_ENG" nour.eng
declare -A WHO=(["$JAR_OP"]="sara.op (operator)" ["$JAR_OP2"]="youssef.op (operator)" ["$JAR_ENG"]="nour.eng (engineer)")

# ---------------- J1 ----------------
F=$OUT/02-http/J1-browse-filter-inspect.txt
req $F GET "/api/machines" "$JAR_OP"
req $F GET "/api/machines?status=warning" "$JAR_OP"
req $F GET "/api/machines?status=warning,out_of_range&q=station" "$JAR_OP"
req $F GET "/api/machines?q=zzz-no-match" "$JAR_OP"
req $F GET "/api/machines/1" "$JAR_OP"
req $F GET "/api/machines/999" "$JAR_OP"
req $F GET "/api/machines/abc" "$JAR_OP"
req $F GET "/api/tickets?status=open&priority=high" "$JAR_OP"
req $F GET "/api/machines" ""   # no session → 401

# ---------------- J2 ----------------
F=$OUT/02-http/J2-create-ticket.txt
{ echo "# Ticket count BEFORE"; q "SELECT COUNT(*) AS tickets FROM tickets"; echo; } >> $F
req $F POST "/api/tickets" "$JAR_OP" '{"machineId":2,"faultType":"under_temperature","priority":"medium","observedTempC":22.5,"description":"Mould temperature dropped below 25 °C during the second shift."}'
NEW_ID=$(node scripts/db-query.js "SELECT MAX(id) AS id FROM tickets" | grep -oE '│ +[0-9]+ +│ *$' | grep -oE '[0-9]+')
{ echo "# Stored row for the new ticket (id $NEW_ID)"; q "SELECT id, machine_id, fault_type, priority, observed_temp_c, status, created_by, created_at, description FROM tickets WHERE id = $NEW_ID"; echo; } >> $F

F=$OUT/02-http/J2-invalid-input.txt
echo "# Browser validation bypassed: requests sent directly with curl. Row count is checked after each one." >> $F
for body in \
  '{"machineId":2,"faultType":"other","priority":"low","description":"   too short  "}' \
  '{"machineId":999,"faultType":"other","priority":"low","description":"Unknown machine id test case."}' \
  '{"machineId":2,"faultType":"other","priority":"low","observedTempC":450,"description":"Temperature far above the allowed range."}' \
  '{"machineId":2,"faultType":"fire","priority":"urgent","description":"Fault type and priority not in the allowed lists."}' \
  '{"machineId":3,"faultType":"overheating","priority":"high","description":"Duplicate of the open conveyor overheating ticket."}'; do
  { echo "# rows before:"; q "SELECT COUNT(*) AS tickets FROM tickets"; } >> $F
  req $F POST "/api/tickets" "$JAR_OP2" "$body"
  { echo "# rows after:"; q "SELECT COUNT(*) AS tickets FROM tickets"; echo "--------------------------------------------------"; } >> $F
done
req $F POST "/api/tickets" "" '{"machineId":2,"faultType":"other","priority":"low","description":"No session at all, should be 401."}'

# ---------------- Persistence across restart ----------------
F=$OUT/03-data/persistence-restart.txt
echo "# 1) Ticket #$NEW_ID was created above. Stopping the server (process $SERVER_PID)..." >> $F
stop_server; echo "# server stopped at $(date -u +%FT%TZ); curl now fails:" >> $F
curl -s -o /dev/null -w "health check → %{http_code} (000 = no server)\n" "$BASE/api/health" >> $F
start_server; echo "# 2) server started again at $(date -u +%FT%TZ) as process $SERVER_PID" >> $F
echo "# 3) the old session cookie still works because sessions are stored in SQLite:" >> $F
req $F GET "/api/tickets/$NEW_ID" "$JAR_OP"
{ echo "# 4) matching row read directly from data/twinops.db"; q "SELECT id, status, fault_type, description, created_at FROM tickets WHERE id = $NEW_ID"; } >> $F

# ---------------- J3 ----------------
F=$OUT/02-http/J3-review-update.txt
{ echo "# Overview count BEFORE (machine 2 open tickets) and DB row BEFORE"; q "SELECT id, openTickets FROM (SELECT m.id, (SELECT COUNT(*) FROM tickets t WHERE t.machine_id=m.id AND t.status<>'resolved') AS openTickets FROM machines m) WHERE id = 2"; q "SELECT id, status, assigned_to, resolution_notes, started_at, resolved_at FROM tickets WHERE id = $NEW_ID"; echo; } >> $F
req $F GET "/api/tickets/$NEW_ID" "$JAR_ENG"
echo "# --- access rule ---" >> $F
req $F PATCH "/api/tickets/$NEW_ID" "$JAR_OP" '{"status":"in_progress"}'
req $F PATCH "/api/tickets/$NEW_ID" "" '{"status":"in_progress"}'
echo "# --- business rule: cannot skip Open → Resolved ---" >> $F
req $F PATCH "/api/tickets/$NEW_ID" "$JAR_ENG" '{"status":"resolved","resolutionNotes":"Trying to skip the In progress step."}'
echo "# --- progress ---" >> $F
req $F PATCH "/api/tickets/$NEW_ID" "$JAR_ENG" '{"status":"in_progress","assignToMe":true}'
echo "# --- business rule: resolve without notes ---" >> $F
req $F PATCH "/api/tickets/$NEW_ID" "$JAR_ENG" '{"status":"resolved"}'
echo "# --- resolve ---" >> $F
req $F PATCH "/api/tickets/$NEW_ID" "$JAR_ENG" '{"status":"resolved","resolutionNotes":"Mould chiller setpoint was 18 °C instead of 35 °C; corrected and verified 38 °C at the mould."}'
echo "# --- business rule: Resolved → Open is refused; resolved ticket is locked ---" >> $F
req $F PATCH "/api/tickets/$NEW_ID" "$JAR_ENG" '{"status":"open"}'
{ echo "# DB row AFTER and overview count AFTER"; q "SELECT id, status, assigned_to, resolution_notes, started_at, resolved_at FROM tickets WHERE id = $NEW_ID"; q "SELECT id, openTickets FROM (SELECT m.id, (SELECT COUNT(*) FROM tickets t WHERE t.machine_id=m.id AND t.status<>'resolved') AS openTickets FROM machines m) WHERE id = 2"; } >> $F
req $F GET "/api/machines?q=forming" "$JAR_OP"

# ---------------- Machine CRUD and cancel ----------------
F=$OUT/02-http/CRUD-machines-and-cancel.txt
req $F POST "/api/machines" "$JAR_OP" '{"name":"Trim Press TRM-01","type":"other","minTempC":20,"maxTempC":45}'
req $F POST "/api/machines" "$JAR_ENG" '{"name":"Trim Press TRM-01","type":"other","minTempC":45,"maxTempC":20}'
req $F POST "/api/machines" "$JAR_ENG" '{"name":"Trim Press TRM-01","type":"other","minTempC":20,"maxTempC":45}'
MID=$(node scripts/db-query.js "SELECT MAX(id) AS id FROM machines" | grep -oE '│ +[0-9]+ +│ *$' | grep -oE '[0-9]+')
req $F PUT "/api/machines/$MID" "$JAR_ENG" '{"name":"Trim Press TRM-01","type":"other","minTempC":20,"maxTempC":50,"active":false}'
req $F DELETE "/api/machines/3" "$JAR_ENG"
req $F DELETE "/api/machines/$MID" "$JAR_ENG"
req $F POST "/api/tickets" "$JAR_OP2" '{"machineId":1,"faultType":"mechanical","priority":"low","description":"Raised by mistake, will cancel it."}'
CID=$(node scripts/db-query.js "SELECT MAX(id) AS id FROM tickets" | grep -oE '│ +[0-9]+ +│ *$' | grep -oE '[0-9]+')
req $F DELETE "/api/tickets/$CID" "$JAR_OP"
req $F DELETE "/api/tickets/$CID" "$JAR_OP2"
req $F DELETE "/api/tickets/2" "$JAR_OP2"

# ---------------- Security ----------------
F=$OUT/05-security/security-controls.txt
echo "# Security headers on the HTML page" >> $F
curl -s -I "$BASE/" >> $F; echo >> $F
echo "# CSRF control: form-encoded POST with a valid session → 415, nothing saved" >> $F
{ echo "# rows before:"; q "SELECT COUNT(*) AS tickets FROM tickets"; } >> $F
curl -s -i -b "$JAR_OP" -X POST "$BASE/api/tickets" -d 'machineId=2&faultType=other&priority=low&description=forged+cross-site+form' >> $F; echo >> $F
{ echo "# rows after:"; q "SELECT COUNT(*) AS tickets FROM tickets"; echo; } >> $F
echo "# Brute force: 5 wrong passwords then the correct one → 429" >> $F
for i in 1 2 3 4 5; do curl -s -o /dev/null -w "attempt $i → %{http_code}\n" -H 'Content-Type: application/json' -d '{"username":"hassan.eng","password":"wrong"}' "$BASE/api/auth/login" >> $F; done
curl -s -w " → %{http_code}\n" -H 'Content-Type: application/json' -d "{\"username\":\"hassan.eng\",\"password\":\"$DEMO_PASSWORD\"}" "$BASE/api/auth/login" >> $F; echo >> $F
echo "# Passwords are stored as bcrypt hashes" >> $F
q "SELECT username, role, substr(password_hash, 1, 29) || '…' AS password_hash_prefix FROM users" >> $F
echo "# SQL injection attempt in a search parameter is treated as text" >> $F
req $F GET "/api/tickets?q=%27%3B%20DROP%20TABLE%20tickets%3B%20--" "$JAR_OP"
q "SELECT COUNT(*) AS tickets_still_there FROM tickets" >> $F
echo "# Forged session cookie" >> $F
curl -s -i -H 'Cookie: twinops.sid=s%3Aforged.signature' "$BASE/api/machines" >> $F; echo >> $F
echo "# Secrets are not committed" >> $F
{ echo "$ git check-ignore -v .env"; git check-ignore -v .env; echo "$ git ls-files | grep -c '^.env$'"; git ls-files | grep -c '^.env$'; } >> $F 2>&1
echo "# Stored XSS payload (rendered with textContent in the UI, see evidence/05-security/xss-rendered-as-text.png)" >> $F
req $F POST "/api/tickets" "$JAR_OP" '{"machineId":1,"faultType":"other","priority":"low","description":"<img src=x onerror=alert(1)> heater zone 1 tripped"}'

stop_server
rm -f "$JAR_OP" "$JAR_ENG" "$JAR_OP2"
echo "HTTP evidence written to $OUT/02-http, $OUT/03-data and $OUT/05-security"
