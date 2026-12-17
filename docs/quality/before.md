# Quality baseline before the 97-98 programme (`783b52a`)

Every number below is copied from a saved command output under [`docs/evidence/baseline/`](../evidence/baseline/). Two sources are used:

- **Local**: run on the owner's Windows 11 machine (Node 22.23.2, Python 3.13.5, Docker 29.6.1) at commit `783b52a`.
- **CI**: the raw job logs of the last green `main` run, [49314881784](https://github.com/Souvik-Mukherjee58/SupplyChainX/actions/runs/49314881784), also at `783b52a`, saved in [`ci-49314881784/`](../evidence/baseline/ci-49314881784/jobs.tsv).

Local Node test gates must run from `A:\SupplyChainX` (upper-case drive letter): from `a:\` Vitest loads twice and every suite fails with "failed to find the runner". CI is not affected.

## Static gates

| Gate                        | Result                                      | Evidence                                                      |
| --------------------------- | ------------------------------------------- | ------------------------------------------------------------- |
| ESLint (`--max-warnings=0`) | pass                                        | [lint.txt](../evidence/baseline/lint.txt)                     |
| Prettier                    | pass                                        | [format-check.txt](../evidence/baseline/format-check.txt)     |
| TypeScript `checkJs` strict | pass                                        | [typecheck.txt](../evidence/baseline/typecheck.txt)           |
| dependency-cruiser layers   | 0 violations, 186 modules, 585 dependencies | [layer-check.txt](../evidence/baseline/layer-check.txt)       |
| madge circular              | 0 cycles                                    | [circular-check.txt](../evidence/baseline/circular-check.txt) |
| docs link/citation check    | pass                                        | [docs-check.txt](../evidence/baseline/docs-check.txt)         |
| shared copies in sync       | pass                                        | [shared-check.txt](../evidence/baseline/shared-check.txt)     |
| purpose headers             | pass                                        | [purpose-check.txt](../evidence/baseline/purpose-check.txt)   |
| knip                        | 0 findings                                  | [knip.txt](../evidence/baseline/knip.txt)                     |
| jscpd                       | 44 clones, 485 duplicated lines (1.88%)     | [dup.txt](../evidence/baseline/dup.txt)                       |
| ruff (`app`, `scripts`)     | pass                                        | [ml-ruff.txt](../evidence/baseline/ml-ruff.txt)               |
| mypy (`app`)                | pass, 18 source files                       | [ml-mypy.txt](../evidence/baseline/ml-mypy.txt)               |

## Tests and coverage

| Suite                        | Tests      | Lines            | Branches     | Scope of the coverage number                                                | Evidence                                                                          |
| ---------------------------- | ---------- | ---------------- | ------------ | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Backend unit + integration   | 527 passed | 98.16%           | 83.33%       | `service.js`, `*Service.js`, `delayPredictor.js` only (the configured gate) | [backend-test-coverage.txt](../evidence/baseline/backend-test-coverage.txt)       |
| Backend, whole `backend/src` | 527 passed | 89.37%           | 69.88%       | every file under `backend/src`                                              | [backend-coverage-all-src.txt](../evidence/baseline/backend-coverage-all-src.txt) |
| Backend Redis integration    | 3 passed   | n/a              | n/a          |                                                                             | [backend-redis.txt](../evidence/baseline/backend-redis.txt)                       |
| Backend concurrency          | 4 passed   | n/a              | n/a          |                                                                             | [backend-concurrency.txt](../evidence/baseline/backend-concurrency.txt)           |
| Frontend unit + component    | 162 passed | 95.92%           | 83.07%       | all of `frontend/src` except `main.jsx`                                     | [frontend-test-coverage.txt](../evidence/baseline/frontend-test-coverage.txt)     |
| ML pytest                    | 68 passed  | 97% (statements) | not measured | `ml-service/app`                                                            | [ml-pytest-coverage.txt](../evidence/baseline/ml-pytest-coverage.txt)             |
| Playwright e2e (chromium)    | 8 passed   | n/a              | n/a          |                                                                             | [e2e.txt](../evidence/baseline/e2e.txt)                                           |

The backend's configured coverage gate (97% lines) covers service files only. Across the whole of `backend/src`, coverage is 89.37% lines and 69.88% branches. The programme's backend target of 97+ is measured against that whole-source number.

## Mutation testing

| Target                               | Scope                                                                                         | CI score                                                | Local score                                  | Break | Evidence                                                                                                            |
| ------------------------------------ | --------------------------------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------- |
| Backend (Stryker)                    | `utils/money.js`, `utils/pagination.js`, `procurement/schema.js`, `inventory/movementMath.js` | 91.10% (215 killed, 21 survived)                        | 90.25% (213 killed, 23 survived)             | 85    | [CI](../evidence/baseline/ci-49314881784/backend-mutation.log), [local](../evidence/baseline/backend-stryker.txt)   |
| Frontend (Stryker)                   | `src/api/**`, `src/hooks/**`                                                                  | 86.22% (677 killed, 24 timeout, 103 survived, 9 no-cov) | 83.52% (678 killed, 1 timeout, 125 survived) | 75    | [CI](../evidence/baseline/ci-49314881784/frontend-mutation.log), [local](../evidence/baseline/frontend-stryker.txt) |
| ML (mutmut, `python:3.12` container) | `app/features.py`, `scripts/forecast_metrics.py`                                              | 84.81% (614 / 724)                                      | 84.81% (614 / 724)                           | 80    | [CI](../evidence/baseline/ci-49314881784/ml-mutation.log), [local](../evidence/baseline/ml-mutmut.txt)              |

The backend scores differ by two mutants between CI and local. The frontend difference in timeouts and survivors is partly environmental: the local run overlapped with a `frontend/package.json` edit. CI is the authoritative baseline. Both are recorded because the same commit does not give a stable score, which is a finding in its own right.

## Load (k6 smoke, `strict` mode, seeded synthetic org)

| Run   | Requests | Failed | p95       | p99       | Checks        | Evidence                                                         |
| ----- | -------- | ------ | --------- | --------- | ------------- | ---------------------------------------------------------------- |
| CI    | 3,552    | 0.00%  | 219.83 ms | 330.64 ms | 3,549 / 3,549 | [k6-smoke.log](../evidence/baseline/ci-49314881784/k6-smoke.log) |
| Local | 3,931    | 0.00%  | 166.87 ms | 547.46 ms | 3,928 / 3,928 | [k6-smoke.txt](../evidence/baseline/k6-smoke.txt)                |

## Suppressions, skips and duplication

From [suppressions-and-skips.txt](../evidence/baseline/suppressions-and-skips.txt), a `git grep` at `783b52a`:

- `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `type: ignore`, `noqa`, coverage-ignore pragmas, `Stryker disable`: **0** each.
- `pyright: ignore`: **1** (`ml-service/tests/test_error_catalog.py`).
- Test skips (`.only(`, `xit(`, `xdescribe(`, `pytest.mark.skip`, `pytest.skip(`, `skipif`, `test.fixme`): **0**. The 15 `.skip(` hits are Mongoose pagination calls (`Model.find().skip(n)`), not test skips.

From [duplicate-enums.txt](../evidence/baseline/duplicate-enums.txt) (`node scripts/find-duplicate-enums.js`): **14** closed literal sets (roles, statuses, movement types, carriers, model names, notification types, query booleans) are defined in more than one file. The error-code catalog has three JavaScript files (`shared/`, `backend/src/shared/`, `frontend/src/shared/`) plus a generated `ml-service/app/error_codes.json`, kept in step by `scripts/sync-shared.js`.

## Gaps against the programme targets

| Target                      | Baseline          | Goal      |
| --------------------------- | ----------------- | --------- |
| Backend mutation            | 91.10% on 4 files | 95%       |
| Frontend mutation           | 86.22%            | 90%       |
| ML mutation                 | 84.81%            | 90%       |
| Backend lines (whole `src`) | 89.37%            | 97%       |
| Frontend lines / branches   | 95.92% / 83.07%   | 95% / 90% |
| ML statements               | 97%               | 97%       |
| Copies of the error catalog | 4                 | 1         |
| Duplicated literal sets     | 14                | 0         |
