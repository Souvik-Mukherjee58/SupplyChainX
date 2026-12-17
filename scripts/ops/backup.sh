#!/usr/bin/env bash
# Purpose: Back up the SupplyChainX MongoDB database to a gzip archive (mongodump), from the Compose stack.
# Usage: scripts/ops/backup.sh [output-file]   (default backups/supplychainx-<UTC timestamp>.archive.gz)
# Against a managed cluster, run `mongodump --uri "$MONGO_URI" --archive --gzip` instead.
set -euo pipefail
OUT="${1:-backups/supplychainx-$(date -u +%Y%m%dT%H%M%SZ).archive.gz}"
mkdir -p "$(dirname "$OUT")"
docker compose exec -T mongo mongodump --quiet --db supplychainx --archive --gzip > "$OUT"
BYTES=$(wc -c < "$OUT")
[[ "$BYTES" -gt 0 ]] || { echo "backup is empty: $OUT" >&2; exit 1; }
echo "backup written: $OUT ($BYTES bytes)"
