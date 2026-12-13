# Contributing to SupplyChainX AI

This guide documents every local quality gate enforced in CI before opening or updating a pull request.

## Branch & Commit Discipline

- Branch from `build/phase2` (`git checkout -b <type>/<topic>`).
- Never rewrite history or push directly to default/release branches.
- Use Conventional Commits (`feat(...)`, `fix(...)`, `refactor(...)`, `test(...)`, `ci(...)`, `docs(...)`).
- Zero generative AI / LLM features, zero TypeScript `.ts`/`.tsx` files (JavaScript + strict JSDoc `// @ts-check` only).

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
