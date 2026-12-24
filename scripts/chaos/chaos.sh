#!/usr/bin/env bash
# Purpose: Chaos drill against the running Compose stack: Redis down, ML down, MongoDB primary step-down.
# Each scenario proves graceful degradation (no 5xx except a retryable 503) and recovery.
#
# Usage: docker compose up -d --build --wait && scripts/chaos/chaos.sh
# Exit code: 0 when every scenario passed; the summary lists each check.
set -uo pipefail

API="${API_URL:-http://localhost:4000}"
METRICS_TOKEN="${METRICS_TOKEN:-local-dev-metrics-token}"
FAILED=0
CHECKS=0

pass() { CHECKS=$((CHECKS + 1)); echo "  ok   $*"; }
fail() { CHECKS=$((CHECKS + 1)); FAILED=$((FAILED + 1)); echo "  FAIL $*"; }
expect() { # expect <label> <want-regex> <got>
  if [[ "$3" =~ ^($2)$ ]]; then pass "$1 ($3)"; else fail "$1: wanted $2, got $3"; fi
}
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$@"; }
until_code() { # until_code <seconds> <want-regex> <curl args...>
  local deadline=$((SECONDS + $1)) want="$2"; shift 2
  local got=000
  while ((SECONDS < deadline)); do
    got=$(code "$@")
    [[ "$got" =~ ^($want)$ ]] && { echo "$got"; return 0; }
    sleep 1
  done
  echo "$got"
}
outbox_pending() {
  curl -s --max-time 10 -H "X-Metrics-Token: $METRICS_TOKEN" "$API/metrics" |
    awk '/^supplychainx_outbox_pending_total /{print $2}'
}

echo "== setup"
EMAIL="chaos-$(date +%s)@chaos.test"
TOKEN=$(curl -s -X POST "$API/api/v1/auth/register" -H 'Content-Type: application/json' \
  -d "{\"orgName\":\"Chaos Org\",\"name\":\"Chaos\",\"email\":\"$EMAIL\",\"password\":\"StrongPassword123!\"}" |
  sed -n 's/.*"accessToken":"\([^"]*\)".*/\1/p')
[[ -n "$TOKEN" ]] && pass "registered a synthetic org" || { fail "register"; exit 1; }
AUTH=(-H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json')
WH=$(curl -s -X POST "$API/api/v1/warehouses" "${AUTH[@]}" \
  -d '{"code":"WH-CH","name":"Chaos Hub","location":{"city":"Pune","country":"IN"},"capacityUnits":100000}' |
  sed -n 's/.*"_id":"\([a-f0-9]\{24\}\)".*/\1/p' | head -1)
PR=$(curl -s -X POST "$API/api/v1/products" "${AUTH[@]}" \
  -d '{"sku":"SKU-CH","name":"Chaos Part","category":"parts","unitCostPaise":100,"reorderPoint":1}' |
  sed -n 's/.*"_id":"\([a-f0-9]\{24\}\)".*/\1/p' | head -1)
MOVE="{\"type\":\"receipt\",\"productId\":\"$PR\",\"warehouseId\":\"$WH\",\"quantity\":5,\"unitCostPaise\":100}"
expect "baseline write" '201' "$(code -X POST "$API/api/v1/inventory/movements" "${AUTH[@]}" -d "$MOVE")"

echo "== Redis down"
docker compose stop redis >/dev/null
sleep 3
expect "health while Redis is down" '200' "$(code "$API/health")"
expect "ready fails while Redis (required) is down" '503' "$(code "$API/ready")"
expect "reads keep working" '200' "$(code "$API/api/v1/products" "${AUTH[@]}")"
expect "writes still commit (outbox keeps the events)" '201' \
  "$(code -X POST "$API/api/v1/inventory/movements" "${AUTH[@]}" -d "$MOVE")"
sleep 15 # longer than the old retry limit (~5.5 s) that made the client give up for good
docker compose start redis >/dev/null
expect "ready recovers without a restart" '200' "$(until_code 90 200 "$API/ready")"
deadline=$((SECONDS + 90)); pending=x
while ((SECONDS < deadline)); do
  pending=$(outbox_pending)
  [[ "$pending" == "0" ]] && break
  sleep 2
done
expect "outbox drains after Redis returns" '0' "$pending"

echo "== ML service down"
# F8/F10: an ML outage degrades the API (200 "degraded"), never fails readiness. Reorders raised
# during the outage are drafted from history; anomaly checks retry with backoff and complete once ML
# returns, so the outbox drains with nothing left PENDING or DISPATCHED.
PR_LOW=$(curl -s -X POST "$API/api/v1/products" "${AUTH[@]}" \
  -d '{"sku":"SKU-CH-LOW","name":"Chaos Low","category":"parts","unitCostPaise":100,"reorderPoint":50}' |
  sed -n 's/.*"_id":"\([a-f0-9]\{24\}\)".*/\1/p' | head -1)
expect "low-stock product stocked before the outage" '201' "$(code -X POST "$API/api/v1/inventory/movements" "${AUTH[@]}" \
  -d "{\"type\":\"receipt\",\"productId\":\"$PR_LOW\",\"warehouseId\":\"$WH\",\"quantity\":60,\"unitCostPaise\":100}")"
docker compose stop ml >/dev/null
sleep 2
expect "ready stays 200 while ML is down" '200' "$(code "$API/ready")"
ready_body=$(curl -s --max-time 10 "$API/ready")
[[ "$ready_body" == *'"status":"degraded"'* && "$ready_body" == *'"ml":"down"'* ]] &&
  pass "ready reports degraded with ml down" || fail "ready body: $ready_body"
expect "core reads unaffected" '200' "$(code "$API/api/v1/inventory/balances" "${AUTH[@]}")"
expect "core writes unaffected" '201' \
  "$(code -X POST "$API/api/v1/inventory/movements" "${AUTH[@]}" -d "$MOVE")"
expect "a low-stock issue during the outage commits" '201' "$(code -X POST "$API/api/v1/inventory/movements" "${AUTH[@]}" \
  -d "{\"type\":\"issue\",\"productId\":\"$PR_LOW\",\"warehouseId\":\"$WH\",\"quantity\":20}")"
expect "forecast fails cleanly, not 500" '200|502|503|504' \
  "$(code -X POST "$API/api/v1/forecast/demand" "${AUTH[@]}" -d "{\"productId\":\"$PR\",\"horizonDays\":7}")"
sleep 10 # anomaly checks are now failing and backing off (backend/src/queues/retryPolicy.js)
docker compose start ml >/dev/null
deadline=$((SECONDS + 120)); ready_body=""
while ((SECONDS < deadline)); do
  ready_body=$(curl -s --max-time 10 "$API/ready")
  [[ "$ready_body" == *'"status":"ready"'* ]] && break
  sleep 1
done
[[ "$ready_body" == *'"status":"ready"'* ]] && pass "ready reports ready after ML returns" ||
  fail "ready after ML returns: $ready_body"
# Deadline: the retry delay doubles from 1 s, so a 10-20 s outage is retried within about 40 s.
deadline=$((SECONDS + 180)); open=x
while ((SECONDS < deadline)); do
  open=$(docker compose exec -T mongo mongosh supplychainx --quiet --eval \
    'db.outboxevents.countDocuments({ status: { $in: ["PENDING", "DISPATCHED"] } })' 2>/dev/null | tr -d '[:space:]')
  [[ "$open" == "0" ]] && break
  sleep 3
done
expect "outbox drains after ML returns (no PENDING or DISPATCHED)" '0' "$open"
reqs=$(curl -s --max-time 10 "$API/api/v1/procurement/requisitions?limit=100" "${AUTH[@]}")
[[ "$reqs" == *'Auto-reorder (historical_fallback'* ]] &&
  pass "the reorder raised during the outage was drafted from history" ||
  fail "no historical_fallback auto-reorder found"

echo "== MongoDB primary step-down"
docker compose exec -T mongo mongosh --quiet --eval \
  'try { db.adminCommand({ replSetStepDown: 10, force: true }) } catch (e) { print("stepdown: " + e.message) }' \
  >/dev/null 2>&1 || true
statuses=()
for _ in $(seq 1 40); do
  statuses+=("$(code -X POST "$API/api/v1/inventory/movements" "${AUTH[@]}" -d "$MOVE")")
  statuses+=("$(code "$API/api/v1/products" "${AUTH[@]}")")
  sleep 0.5
done
bad=$(printf '%s\n' "${statuses[@]}" | grep -vE '^(200|201|503)$' | sort | uniq -c | tr '\n' ' ')
[[ -z "$bad" ]] && pass "during the election only 200/201/503 were returned (${#statuses[@]} requests)" ||
  fail "unexpected statuses during the election: $bad"
expect "writes recover after the new primary is elected" '201' \
  "$(until_code 60 201 -X POST "$API/api/v1/inventory/movements" "${AUTH[@]}" -d "$MOVE")"

echo "== summary: $((CHECKS - FAILED))/$CHECKS checks passed"
((FAILED == 0))
