# Contributing to SupplyChainX AI

This guide documents the branch and pull-request workflow and every local quality gate CI enforces.

## Workflow: branch, pull request, review

- Never commit or push to `main` directly. Start each piece of work from the latest `origin/main` on its own branch: `fix/<topic>`, `feat/<topic>`, or `build/<topic>`.
- CI runs on pushes to `main`, `build/**` and `src/**`, and on pull requests into them. Push a `build/**` branch when you want CI before opening a pull request.
- Open a pull request into `main` when the branch is green. Merge only after review and a green CI run on the final commit; the owner merges.
- Never force-push a branch someone else may have pulled, and never rewrite `main`'s history.
- One concern per commit, using Conventional Commits (`feat(...)`, `fix(...)`, `refactor(...)`, `test(...)`, `ci(...)`, `docs(...)`). Reference the finding or issue id in the message when there is one.
- A defect fix starts with a failing regression test; keep its failing and passing output as evidence (for example `docs/evidence/<programme>/<id>-before.txt` and `-after.txt`).
- No generative AI / LLM features, and no TypeScript `.ts`/`.tsx` source (JavaScript with strict JSDoc `// @ts-check`).
- No behaviour change unless the change is the point of the commit. Existing tests stay unchanged: add tests, and never skip, delete or loosen one, or lower a threshold.
- An API, schema or contract change needs an ADR with the options before any code.

### Pre-push checks

Run `npm run verify` before every push. It must report every gate as `PASS`: format, lint, typecheck, layering, cycles, docs, single-source shared value sets, purpose comments, knip, duplication, audits, ruff, mypy, and the backend, frontend and ML test suites with coverage.

If CI on your branch goes red, fix it on the branch before asking for review. If `main` goes red after a merge, fixing it comes first.

## Local Quality Gates

### 1. Formatting, Linting & Static Complexity

```bash
npm run format:check
npm run lint
```

- `eslint . --max-warnings=0` enforces:
  - Cyclomatic complexity `<= 10`, nesting `max-depth <= 3`, `max-params <= 4`
  - Max lines `<= 300` (`<= 200` for `frontend/src/components/*.jsx`) and `max-lines-per-function <= 60`
  - Zero `console.*`, zero direct `process.env` outside `backend/src/config/env.js`, zero `res.status().json()` outside error/envelope boundaries
  - `react-hooks/exhaustive-deps` as error, `jsx-a11y/recommended`, and strict `import-x/order`

### 2. Type Checking (`// @ts-check` + JSDoc + mypy)

```bash
npm run typecheck
```

- Runs `tsc -p tsconfig.check.json --noEmit` (`strict`, `checkJs`, `noImplicitAny`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`) across 100% of `backend/src`, `shared`, and `frontend/src`.
- Zero `{*}`, `{any}`, `Object`, or `Function` types; inline `@type` casts capped at `<= 5` repo-wide in [type-escapes.md](docs/quality/type-escapes.md).

### 3. Architectural Layering & Circular Dependencies

```bash
npm run layer-check
npm run circular-check
```

- `depcruise` verifies `.dependency-cruiser.cjs` layering (`routes -> controllers -> services -> repositories -> models`, no Express in services, no direct Mongoose models outside repositories).
- `madge` guarantees 0 import cycles across `backend/src` and `frontend/src`.

### 4. Backend Tests, Coverage, Mutation & Concurrency

```bash
npm --prefix backend run test:unit
npm --prefix backend run test:coverage
npm --prefix backend run test:mutation
npm --prefix backend run test:concurrency
# With Redis running on localhost:6379:
npm --prefix backend run test:redis
```

- Coverage gate (`vitest.config.js`): backend service lines `>= 94%`.
- Stryker mutation gate (`stryker.config.mjs`): core domain modules `>= 80%`.

### 5. Frontend Tests & End-to-End + Axe

```bash
npm --prefix frontend run test:coverage
npm --prefix frontend run build
npm --prefix frontend run test:e2e
```

### 6. ML Service Lint, Strict Types, Tests & Mutation

```bash
cd ml-service
.venv/Scripts/ruff check app scripts
.venv/Scripts/mypy app
.venv/Scripts/pytest tests --cov=app --cov-fail-under=85 -v
.venv/Scripts/mutmut run   # Linux/macOS CI runner executes full suite with fork(); >= 80% kill threshold
```

### 7. Dependency Vulnerability Audits & k6 Smoke

```bash
npm audit --audit-level=high
npm --prefix backend audit --audit-level=high
npm --prefix frontend audit --audit-level=high
ml-service/.venv/Scripts/pip-audit -r ml-service/requirements.txt
```
