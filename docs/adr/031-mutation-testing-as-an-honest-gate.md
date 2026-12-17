# ADR-031: Mutation Scores Come From Full Runs on Explicit Scopes

## Status

Accepted. Extends [ADR-024](024-coverage-mutation-and-bundle-gates.md).

## Context

At baseline, CI's frontend mutation score of 86.22% reused 823 of its 824 mutant results from a cached incremental file ([frontend-mutation.txt](../evidence/baseline/ci-49314881784/frontend-mutation.txt)). A full run on the same code scored 82.41% ([first full run](../evidence/phase2/frontend-stryker-first-full-run.txt)). On the backend, an incremental run reported 96.13% where a forced full run reported 98.37%, because static (module-level) mutants kept stale results. The frontend mutation config also silently ran every page test: `mergeConfig` concatenates arrays, so a "focused" `include` added to the base instead of replacing it.

## Decision

1. Stryker runs in full (`incremental: false` in `backend/stryker.config.mjs` and `frontend/stryker.config.mjs`), and CI no longer caches the incremental file.
2. Scopes are explicit. Backend: domain value objects, money and pagination utilities, ML feature arithmetic, the procurement schema, movement math and carrier transitions. Frontend: `src/api/**` and `src/hooks/**`, run against the focused unit tests (`frontend/vitest.mutation.config.js` overrides `include`). ML (mutmut): `features.py`, `features_v2.py`, `feature_math.py`, both baseline models and `scripts/forecast_metrics.py`.
3. Break thresholds: backend 95, frontend 90, ML 90 (`scripts/ml/mutmut_score.py --floor 90`, counting only killed mutants).
4. Survivors are either killed with an assertion or listed with a reason in [mutation-survivors.md](../quality/mutation-survivors.md). Killable survivors that remain are listed separately from equivalent ones.

## Proof

- Backend: 99.17% ([backend-stryker.txt](../evidence/phase2/backend-stryker.txt)).
- Frontend: 96.23% ([frontend-stryker.txt](../evidence/phase2/frontend-stryker.txt)).
- ML: 968/1022 killed, 94.72% ([ml-mutmut-ci-50068285291.txt](../evidence/phase2/ml-mutmut-ci-50068285291.txt)).

## Consequences

A full frontend run takes minutes, not hours, because it runs only the focused tests. The scores no longer move between runs of the same code.
