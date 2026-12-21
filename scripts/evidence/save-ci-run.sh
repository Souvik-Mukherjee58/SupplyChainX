#!/usr/bin/env bash
# Purpose: Save every job log of one GitHub Actions run as evidence: <out>/jobs.tsv plus <out>/<job>.txt.
# Usage: scripts/evidence/save-ci-run.sh <run-id> [out-dir]   (default docs/evidence/final/ci-<run-id>)
# Needs the gh CLI, signed in. Logs are saved raw, as GitHub serves them.
set -euo pipefail
RUN="${1:?usage: save-ci-run.sh <run-id> [out-dir]}"
OUT="${2:-docs/evidence/final/ci-$RUN}"
mkdir -p "$OUT"
gh run view "$RUN" --json jobs -q '.jobs[] | [.databaseId, .name, .conclusion] | @tsv' > "$OUT/jobs.tsv"
while IFS=$'\t' read -r id name _; do
  gh run view "$RUN" --log --job "$id" > "$OUT/$name.txt"
done < "$OUT/jobs.tsv"
gh run view "$RUN" --json headSha,conclusion,createdAt,url -q '"commit \(.headSha)\nconclusion \(.conclusion)\ncreated \(.createdAt)\nurl \(.url)"' > "$OUT/run.txt"
echo "saved $(wc -l < "$OUT/jobs.tsv") job logs to $OUT"
