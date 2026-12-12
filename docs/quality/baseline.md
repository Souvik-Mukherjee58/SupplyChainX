# SupplyChainX Source Quality Baseline (`src/sde3-10` @ `d1e32fa`)

Measured on branch `src/sde3-10` branched from `build/phase2` (`d1e32fa`). Every metric below comes directly from running the recorded command.

## 1. File Counts, Line Counts, `@ts-check`, JSDoc & Code Hygiene

Command: Node workspace scanner across `backend/src`, `shared`, `frontend/src`, `ml-service/app`, `ml-service/scripts`.

| Area                           | Files | Total Lines |                      `> 300` Lines | `// @ts-check` | JSDoc `{*}`/`{any}`/`{Object}`/`{Function}` | `console.*` / `print()` | `TODO`/`FIXME` | Suppress (`eslint-disable`/`@ts-ignore`/`noqa`) |    Broad `except` |
| ------------------------------ | ----: | ----------: | ---------------------------------: | -------------: | ------------------------------------------: | ----------------------: | -------------: | ----------------------------------------------: | ----------------: |
| `backend/src` (`.js`)          |   126 |      10,457 |                                  0 |       47 / 126 |                                          27 |     1 (`worker.js:247`) |              0 |                                               0 |                 0 |
| `shared` (`.js`, `.json`)      |     1 |         116 |                                  0 |       0 / 0 JS |                                           0 |                       0 |              0 |                                               0 |                 0 |
| `frontend/src` (`.js`, `.jsx`) |    37 |       4,972 |                                  0 |         2 / 37 |                                           1 |                       0 |              0 |                                               0 |                 0 |
| `ml-service/app` (`.py`)       |    13 |       1,139 |                                  0 |            N/A |                                         N/A |                       0 |              0 |                                               0 | 3 (`registry.py`) |
| `ml-service/scripts` (`.py`)   |     9 |       1,592 | 1 (`train_delivery_delay.py`: 337) |            N/A |                                         N/A |          17 (`print()`) |              0 |                             20 (`# noqa: E402`) |                 1 |

## 2. TypeScript Strict `checkJs` Baseline (`tsconfig.baseline.json`)

Command:

```bash
npx tsc -p tsconfig.baseline.json # strict: true, checkJs: true, noImplicitAny: true, noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true across backend/src, shared, frontend/src
```

Measured baseline (prior to enabling strict options in `tsconfig.check.json` / adding `@types/*`):

- **Total strict `tsc` errors**: **2,903** (`backend/src`: **1,374**, `frontend/src`: **1,528**, `shared`: **0**)
- Top error codes: `TS7026` (1,022), `TS7031` (865), `TS7006` (593), `TS2339` (72), `TS2345` (70), `TS2322` (62), `TS18048` (49), `TS7016` (43)
- Current `tsconfig.check.json` checks only `47` backend files and `2` frontend files with `strict: false`, `noImplicitAny: false`.

## 3. ESLint Baseline (Strict Target Rules)

Command:

```bash
npx eslint backend/src frontend/src --rule "complexity: [warn, 10]" --rule "max-depth: [warn, 3]" --rule "max-params: [warn, 4]" --rule "max-lines: [warn, 300]" --rule "max-lines-per-function: [warn, 60]"
```

Measured output:

- **Files scanned**: `163` (`backend/src` + `frontend/src`)
- **Errors**: `0`
- **Warnings**: **62** total:
  - `max-lines-per-function` (> 60 lines): **61** warnings across 44 files (`22` backend files, `22` frontend files)
  - `max-params` (> 4 params): **1** warning (`backend/src/modules/shipments/carrierAdapter.js@23`)
  - `complexity` (> 10): **0**
  - `max-depth` (> 3): **0**
  - `max-lines` (> 300): **0**

## 4. Cycles & Architectural Layering Baseline

Commands:

```bash
npx madge --circular --extensions js,jsx backend/src frontend/src
# Layer scan across backend/src modules/services/routes/controllers/models
```

Measured output:

- **Circular dependencies (`madge`)**: `0` cycles across `164` files.
- **Routes importing models**: `0`
- **Services importing Express**: `0`
- **Controllers importing models/repositories**: `0`
- **Services directly importing Mongoose models** (bypassing repositories): **7 imports in `backend/src/modules/`** + **1 in `backend/src/workflows/`**:
  - `backend/src/modules/dlq/service.js` -> `backend/src/queues/models.js`
  - `backend/src/modules/forecast/service.js` -> `backend/src/modules/anomalies/model.js`
  - `backend/src/modules/inventory/service.js` -> `backend/src/queues/models.js`
  - `backend/src/modules/shipments/delayPredictor.js` -> `backend/src/modules/anomalies/model.js`, `backend/src/modules/shipments/model.js`
  - `backend/src/modules/shipments/shipmentHelpers.js` -> `backend/src/modules/suppliers/model.js`, `backend/src/modules/anomalies/model.js`
  - `backend/src/workflows/reorderHelpers.js` -> `backend/src/modules/procurement/model.js`
- **Ad-hoc `res.status().json()` outside `errorHandler` / `envelope.js`**: `2` files (`backend/src/app.js`, `backend/src/modules/auth/routes.js`)
- **`process.env` reads outside `backend/src/config/env.js`**: `backend/src/server.js:13`, `backend/src/worker.js:216`

## 5. Python ML Service (`ruff` + `mypy --strict`)

Commands:

```bash
ml-service/.venv/Scripts/ruff.exe check ml-service/app --select E,F,W,I,B,UP,SIM,C90,N,RET,PTH,ERA,BLE,TRY --config "lint.mccabe.max-complexity = 10" --statistics
ml-service/.venv/Scripts/ruff.exe check ml-service/app ml-service/scripts --select E,F,W,I,B,UP,SIM,C90,N,RET,PTH,ERA,BLE,TRY --config "lint.mccabe.max-complexity = 10" --statistics
ml-service/.venv/Scripts/mypy.exe --strict ml-service/app
```

Measured output:

- **`ruff` (`ml-service/app` only)**: **129 errors** (`49` `E501`, `41` `N815`, `13` `TRY003`, `7` `N803`, `5` `I001`, `3` `N806`, `2` `UP017`, `2` `PTH110`, `2` `PTH105`, `2` `PTH108`, `1` `C901`, `1` `TRY300`, `1` `F401`)
- **`ruff` (`ml-service/app` + `ml-service/scripts`)**: **279 errors** (`162` `E501`, `41` `N815`, `15` `I001`, `14` `TRY003`, `13` `N806`, `12` `N803`, `5` `UP017`, `4` `F401`, `2` `C901`, `2` `PTH110`, `2` `PTH105`, `2` `PTH108`, `2` `B905`, `1` `BLE001`, `1` `F541`, `1` `TRY300`)
- **`mypy --strict ml-service/app`**: **20 errors in 8 files** (checked 13 source files): missing `pandas-stubs` (`import-untyped` in 4 files), `no-any-return` (`2` in `registry.py`), `return-value` (`1` in `features.py`), missing type annotations (`no-untyped-def` across `seasonal_naive.py`, `robust_zscore.py`, `observability.py`, `main.py`).

## 6. Test Counts & Coverage Baseline (`d1e32fa`, CI Run `49009144876`)

| Area                                        | Command                                           |                        Test Count | Coverage                                                         |
| ------------------------------------------- | ------------------------------------------------- | --------------------------------: | ---------------------------------------------------------------- |
| Backend (`backend-tests`)                   | `npm --prefix backend run test:coverage`          |         **458 passed** (23 files) | **95.33%** lines / **93.88%** stmts / **77.85%** branch          |
| Backend Redis (`backend-redis-integration`) | `npm --prefix backend run test:redis`             |             **3 passed** (1 file) | Included in worker integration                                   |
| Backend Concurrency (`concurrency-10x`)     | `npm --prefix backend run test:concurrency` (x10) | **20 passed** (10 iterations x 2) | Stress invariant suite                                           |
| Frontend (`frontend-tests`)                 | `npm --prefix frontend run test:coverage`         |           **42 passed** (6 files) | **98.33%** lines / **92.42%** stmts (`api/`, `context/hooks.js`) |
| ML Service (`ml-tests`)                     | `pytest tests --cov=app --cov-fail-under=85 -v`   |                     **34 passed** | **93.76%** (`593` stmts, `37` missed -> `94%`)                   |
| Playwright E2E + Axe (`e2e`)                | `npm --prefix frontend run test:e2e`              |   **8 passed** (8 parallel specs) | 0 serious/critical `axe` violations                              |
