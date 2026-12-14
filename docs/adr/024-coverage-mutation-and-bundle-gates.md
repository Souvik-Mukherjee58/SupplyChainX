# ADR-024: Coverage, Mutation and Bundle Gates per Service

## Status

Accepted

## Decision

| Service  | Coverage gate                                                  | Mutation gate                                                                                  | Notes                                                                           |
| -------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Backend  | services ≥ 97% lines (`backend/vitest.config.js`)              | Stryker `break: 85` on `money.js`, `pagination.js`, `procurement/schema.js`, `movementMath.js` | Incremental Stryker with a cached incremental file in CI                        |
| Frontend | all of `src` (except `main.jsx`) ≥ 90% lines                   | Stryker `break: 75` on `src/api` and `src/hooks`                                               | Page tests use a shared MSW harness (`frontend/tests/harness.jsx`)              |
| ML       | `--cov-fail-under=95`                                          | mutmut ≥ 80% (unchanged)                                                                       | Hypothesis property tests for features and threshold selection                  |
| Bundle   | first-load JS ≤ measured + 10% (`frontend/bundle-budget.json`) | —                                                                                              | `scripts/bundle-budget.js::measure` sums module entry and modulepreload scripts |

### Frontend mutation set

Stryker mutates `src/api` and `src/hooks` but runs only the focused unit tests in `frontend/tests/unit/` (`frontend/vitest.mutation.config.js`). The first run against the page tests took over 2.5 hours (stopped). Each `api/client.js` mutant re-ran about 99 full-app renders. With the unit set, a local run on 2026-12-14 scored **83.52%** (824 mutants: 678 killed, 1 timeout, 125 survived, 9 without coverage, 11 errors) in about 15 minutes cold and 355 s incremental.

### Test layout

Backend tests that read files outside `backend/` (OpenAPI, ML parity, form parity, error catalog) live in `backend/tests/contracts/`. Stryker runs `vitest.unit.config.js` inside a sandbox copy of `backend/` where those paths do not exist. The contract tests still run in `backend-tests`, and none of them exercises the mutate list, so moving them does not affect the score.

### Root cause fixed along the way

`backend/tests/worker.idempotency.test.js` failed whenever it ran first. A first-ever insert inside a transaction raced Mongoose's background index build, and `withTransaction` re-ran the callback. `backend/tests/setup.js` now initialises every registered model before tests run.

## Consequences

Thresholds only move up. Raising one requires the measured value in the commit message.
