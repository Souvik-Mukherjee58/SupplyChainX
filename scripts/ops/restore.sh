#!/usr/bin/env bash
# Purpose: Restore the SupplyChainX MongoDB database from a backup archive, replacing what is there.
# Usage: scripts/ops/restore.sh <archive-file>
# --drop replaces each collection in the archive. Stop the API and worker first in production.
set -euo pipefail
IN="${1:?usage: restore.sh <archive-file>}"
[[ -s "$IN" ]] || { echo "no such backup: $IN" >&2; exit 1; }
docker compose exec -T mongo mongorestore --quiet --drop --archive --gzip < "$IN"
echo "restored from $IN"
