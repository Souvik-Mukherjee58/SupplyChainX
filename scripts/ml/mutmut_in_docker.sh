#!/usr/bin/env bash
# Purpose: Run mutmut (which needs fork, so not native Windows) on a copy of ml-service + shared
# inside python:3.12, then print the score and the diff of every surviving mutant.
# Usage: scripts/ml/mutmut_in_docker.sh <floor> <output-file>
set -euo pipefail
FLOOR="${1:?floor}"
OUT="${2:?output file}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$(mktemp -d)"
cp -r "$ROOT/shared" "$WORK/"
tar --exclude=.venv --exclude=__pycache__ --exclude=mutants --exclude=.pytest_cache \
  --exclude=.hypothesis -C "$ROOT" -cf - ml-service | tar -xf - -C "$WORK"
cp "$ROOT/scripts/ml/mutmut_score.py" "$WORK/"
HOSTPATH="$(cygpath -m "$WORK" 2>/dev/null || echo "$WORK")"
MSYS_NO_PATHCONV=1 docker run --rm -v "$HOSTPATH:/w" -w /w/ml-service python:3.12 bash -c "
  pip install -q -r requirements.txt -r requirements-dev.txt >/dev/null 2>&1
  mutmut run > /tmp/run.log 2>&1 || true
  tail -2 /tmp/run.log
  python /w/mutmut_score.py --floor $FLOOR; status=\$?
  for m in \$(mutmut results 2>/dev/null | grep -v ': killed' | cut -d: -f1); do echo '=== '\$m; mutmut show \$m 2>/dev/null | tail -n +3; done
  echo EXIT=\$status
" > "$OUT" 2>&1
rm -rf "$WORK"
grep -E "ML mutmut summary|EXIT=" "$OUT"
