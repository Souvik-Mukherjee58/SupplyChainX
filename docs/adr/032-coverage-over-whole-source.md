# ADR-032: Coverage Is Measured Over Whole Source, With Redis-Backed Code Included

## Status

Accepted

## Context

The backend's 97% line-coverage gate covered only service files. Over all of `backend/src` the baseline was 89.37% lines and 69.88% branches ([backend-coverage-all-src.txt](../evidence/baseline/backend-coverage-all-src.txt)). The worker, Redis client, pub/sub and the API entry point were never measured, because they only run against a real Redis or were not importable (`server.js` started itself on import).

## Decision

1. `backend/vitest.config.js` measures `src/**/*.js`. It keeps the old guarantee as per-glob thresholds (97% for each service pattern) and adds a global line floor of 90%. Splitting the old combined glob showed `delayPredictor.js` alone at 95.23%; its realtime notification path is now tested.
2. CI's `backend-tests` job runs with a Redis service and `REDIS_URL`, so the coverage run includes `tests/integration-redis`.
3. `backend/src/server.js::startServer` is an exported function behind an entry-point guard, and is tested directly (`backend/tests/integration/server-startup.test.js`).
4. Frontend: lines 95% and branches 90% over all of `src` (`frontend/vitest.config.js`). ML: 97% (`--cov-fail-under=97`).

## Proof

- Backend with the Redis suite, CI run 50070723791: 93.45% lines; after the worker, realtime and start-up tests, run 50768121385: 97.14% ([backend-tests.txt](../evidence/final/ci-50768121385/backend-tests.txt)). The floor is now 97 with the Redis suite and 95 without.
- Frontend: lines 96.36%, branches 90.94% ([frontend-test-coverage.txt](../evidence/phase2/frontend-test-coverage.txt)).
- ML: 97.69% ([ml-pytest-coverage.txt](../evidence/phase2/ml-pytest-coverage.txt)).

## Consequences

Whole-source coverage is the honest number: the narrower service-only gate had hidden 10 points of untested start-up, worker and realtime code.
