#!/usr/bin/env bash
# Purpose: Prove a backup can be restored: fingerprint every collection, back up, destroy the
# database, restore, and require identical counts and content hashes plus a working API.
# Usage: docker compose up -d --build --wait && scripts/ops/restore-drill.sh
set -euo pipefail
API="${API_URL:-http://localhost:4000}"
ARCHIVE="$(mktemp -d)/drill.archive.gz"

fingerprint() {
  # One line per collection: name, document count and a hash of every document sorted by _id.
  docker compose exec -T mongo mongosh --quiet supplychainx --eval '
    const crypto = require("crypto");
    db.getCollectionNames().sort().forEach((name) => {
      const h = crypto.createHash("sha256");
      let n = 0;
      db.getCollection(name).find().sort({ _id: 1 }).forEach((d) => { h.update(EJSON.stringify(d)); n += 1; });
      print(name + " " + n + " " + h.digest("hex").slice(0, 16));
    });'
}

echo "== seed synthetic data through the API"
EMAIL="drill-$(date +%s)@drill.test"
TOKEN=$(curl -s -X POST "$API/api/v1/auth/register" -H 'Content-Type: application/json' \
  -d "{\"orgName\":\"Drill Org\",\"name\":\"Drill\",\"email\":\"$EMAIL\",\"password\":\"StrongPassword123!\"}" |
  sed -n 's/.*"accessToken":"\([^"]*\)".*/\1/p')
[[ -n "$TOKEN" ]] || { echo "register failed"; exit 1; }
AUTH=(-H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json')
for i in 1 2 3; do
  curl -s -o /dev/null -X POST "$API/api/v1/warehouses" "${AUTH[@]}" \
    -d "{\"code\":\"WH-D$i\",\"name\":\"Drill Hub $i\",\"location\":{\"city\":\"Pune\",\"country\":\"IN\"},\"capacityUnits\":100}"
done

echo "== fingerprint before"
BEFORE=$(fingerprint)
echo "$BEFORE"
[[ $(echo "$BEFORE" | grep -c ' ') -ge 3 ]] || { echo "too few collections to make the drill meaningful"; exit 1; }

echo "== back up, destroy, restore"
bash scripts/ops/backup.sh "$ARCHIVE"
docker compose exec -T mongo mongosh --quiet supplychainx --eval 'db.dropDatabase()' >/dev/null
EMPTY=$(fingerprint)
[[ -z "$EMPTY" ]] || { echo "database was not destroyed: $EMPTY"; exit 1; }
bash scripts/ops/restore.sh "$ARCHIVE"

echo "== fingerprint after"
AFTER=$(fingerprint)
echo "$AFTER"
if [[ "$BEFORE" != "$AFTER" ]]; then
  echo "MISMATCH after restore:"; diff <(echo "$BEFORE") <(echo "$AFTER") || true; exit 1
fi

echo "== the restored data serves the API"
LOGIN=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$API/api/v1/auth/login" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"StrongPassword123!\"}")
[[ "$LOGIN" == "200" ]] || { echo "login after restore returned $LOGIN"; exit 1; }
COUNT=$(curl -s "$API/api/v1/warehouses" "${AUTH[@]}" | sed -n 's/.*"total":\([0-9]*\).*/\1/p')
[[ "$COUNT" == "3" ]] || { echo "expected 3 warehouses after restore, got $COUNT"; exit 1; }
echo "restore drill passed: $(echo "$AFTER" | wc -l) collections identical, login and reads work"
