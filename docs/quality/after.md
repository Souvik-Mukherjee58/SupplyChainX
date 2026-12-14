# SupplyChainX Source Quality Before → After (`build/phase2` @ `d1e32fa` → `src/sde3-10`)

Every metric in the **After** column below was directly produced by running the recorded command on `src/sde3-10`.

## 1. File Counts, Line Counts, `@ts-check`, JSDoc & Code Hygiene

Command: Node workspace scanner across `backend/src`, `shared`, `frontend/src`, `ml-service/app`, `ml-service/scripts`.

| Area                           | Metric                                      |    Before (`d1e32fa`) |        After (`src/sde3-10`) |
| ------------------------------ | ------------------------------------------- | --------------------: | ---------------------------: |
| `backend/src` (`.js`)          | Files / Lines                               |          126 / 10,457 |                 149 / 15,064 |
| `backend/src` (`.js`)          | `> 300` line files                          |                     0 |                        **0** |
| `backend/src` (`.js`)          | `// @ts-check` coverage                     |      47 / 126 (37.3%) |         **149 / 149 (100%)** |
| `backend/src` (`.js`)          | JSDoc `{*}`/`{any}`/`{Object}`/`{Function}` |                    27 |                        **0** |
| `backend/src` (`.js`)          | `console.*` / `TODO` / suppressions         |             1 / 0 / 0 |                **0 / 0 / 0** |
| `shared` (`.js`, `.json`)      | Files / JS `// @ts-check`                   |                 1 / 0 |          **2 / 1 (100% JS)** |
| `frontend/src` (`.js`, `.jsx`) | Files / Lines                               |            37 / 4,972 |                   55 / 7,119 |
| `frontend/src` (`.js`, `.jsx`) | `> 300` line files (`> 200` components)     |                     0 | **0** (`0` > 200 components) |
| `frontend/src` (`.js`, `.jsx`) | `// @ts-check` coverage                     |         2 / 37 (5.4%) |           **55 / 55 (100%)** |
| `frontend/src` (`.js`, `.jsx`) | JSDoc `{*}`/`{any}`/`{Object}`/`{Function}` |                     1 |                        **0** |
| `ml-service/app` (`.py`)       | Files / Lines / `> 300` lines               |        13 / 1,139 / 0 |           15 / 1,764 / **0** |
| `ml-service/app` (`.py`)       | Broad `except` / `print()` / `noqa`         |             3 / 0 / 0 |                **0 / 0 / 0** |
| `ml-service/scripts` (`.py`)   | Files / Lines / `> 300` lines               | 9 / 1,592 / 1 (`337`) |           12 / 1,928 / **0** |
| `ml-service/scripts` (`.py`)   | Broad `except` / inline `noqa`              |                1 / 20 |                    **0 / 0** |

## 2. Static Typing, ESLint & Architectural Layering

| Gate & Command                                                                                                                  |                                          Before (`d1e32fa`) |                    After (`src/sde3-10`) |
| ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------: | ---------------------------------------: |
| `npm run typecheck` (`tsc -p tsconfig.check.json --noEmit` strict `checkJs`)                                                    |                            2,903 strict errors (49 checked) |  **0 errors (205 / 205 JS/JSX checked)** |
| Documented inline `@type` casts ([type-escapes.md](type-escapes.md))                                                            |                                                   Unbounded |               **2 total** (`<= 5` limit) |
| `npm run lint` (`eslint . --max-warnings=0`, complexity 10, depth 3, params 4, lines, jsx-a1y, exhaustive-deps, import-x/order) | 62 strict warnings (`max-lines-per-function`, `max-params`) |                 **0 errors, 0 warnings** |
| `npm run layer-check` (`depcruise --config .dependency-cruiser.cjs backend/src`)                                                |              8 direct model imports from services/workflows | **0 violations (175 modules, 545 deps)** |
| `npm run circular-check` (`madge --circular backend/src frontend/src`)                                                          |                                        0 cycles (164 files) |                 **0 cycles (168 files)** |
| Ad-hoc `res.status().json()` / `process.env` outside `env.js`                                                                   |                                           2 files / 2 files |              **0 / 0 (ESLint-enforced)** |
| `ml-service`: `ruff check app scripts` (`C901 <= 10`)                                                                           |                                   279 errors (129 in `app`) |                             **0 errors** |
| `ml-service`: `mypy app` (`strict = true`)                                                                                      |                                    20 errors across 8 files |             **0 errors across 15 files** |

## 3. Tests, Coverage, Property Suites & Mutation Scores

| Suite & Command                                                             |                                    Before (`d1e32fa`) |                                         After (`src/sde3-10`) |
| --------------------------------------------------------------------------- | ----------------------------------------------------: | ------------------------------------------------------------: |
| Backend tests (`npm --prefix backend run test:coverage`)                    |                                 458 passed (23 files) |                                     **473 passed (25 files)** |
| Backend service coverage (`vitest.config.js`, threshold `>= 94%`)           |                           95.33% lines / 93.88% stmts |                **96.48% lines / 94.51% stmts / 99.18% funcs** |
| Backend unit + `fast-check` property (`npm --prefix backend run test:unit`) |                  4 tests (2 files, no property tests) |                  **17 passed (4 files, 8 property + 9 unit)** |
| Backend mutation (`npm --prefix backend run test:mutation`, Stryker)        |                                        Not configured |                     **92.09%** (`233 / 253` killed, 0 no-cov) |
| Backend concurrency 10x (`npm --prefix backend run test:concurrency`)       |                                     2 tests x 10 runs |     **4 tests x 10 runs** (`+req/PO/shipment/transfer` locks) |
| Backend Redis integration (`npm --prefix backend run test:redis`)           |                                     3 passed (1 file) |                                         **3 passed (1 file)** |
| Frontend tests & coverage (`npm --prefix frontend run test:coverage`)       | 42 passed / 98.33% lines (`api/`, `context/hooks.js`) | **42 passed / 94.38% lines across typed `api/` + `context/`** |
| ML pytest & coverage (`pytest tests --cov=app --cov-fail-under=85 -v`)      |                           34 passed / 93.76% coverage |                               **40 passed / 93.69% coverage** |
| ML mutation (`mutmut run`, CI Linux fork)                                   |                                        Not configured |                               **84.79%** (`613 / 723` killed) |
| Playwright E2E + Axe (`npm --prefix frontend run test:e2e`)                 |                     8 passed (0 serious/critical axe) |                         **8 passed (0 serious/critical axe)** |
