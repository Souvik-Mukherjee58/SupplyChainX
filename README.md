# SupplyChainX AI

Multi-tenant Supply Chain Management & Classic ML Intelligence platform built as a modular monolith (Express + MongoDB + Redis/BullMQ + React/Vite) with a dedicated FastAPI ML service (`pandas`, `numpy`, `scikit-learn`, `xgboost`).

> **Status:** not yet run in a real deployment, and not independently audited. Open items are listed in [after.md](docs/quality/after.md) and [OWNER-TASKS.md](docs/OWNER-TASKS.md).

> **Zero Generative AI**: All intelligence is classic ML and statistical modeling with measured validation metrics, SHA-256 verified model registry artifacts, walk-forward/time-based leakage protection, and PSI drift monitoring.

[![CI](https://github.com/Souvik-Mukherjee58/SupplyChainX/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Souvik-Mukherjee58/SupplyChainX/actions/workflows/ci.yml)

## Quality at a glance

Measured in CI run [50765206460](https://github.com/Souvik-Mukherjee58/SupplyChainX/actions/runs/50765206460), and run [50768121385](https://github.com/Souvik-Mukherjee58/SupplyChainX/actions/runs/50768121385) for backend coverage; each figure links to its saved log. The full before/after comparison, with open items, is in [after.md](docs/quality/after.md).

| Measure                                            | Value                                                                                                                                                                                                 |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mutation score: backend / frontend / ML            | [98.98%](docs/evidence/final/ci-50765206460/backend-mutation.txt) / [95.97%](docs/evidence/final/ci-50765206460/frontend-mutation.txt) / [94.72%](docs/evidence/final/ci-50765206460/ml-mutation.txt) |
| Line coverage: backend (all `src`) / frontend / ML | [97.14%](docs/evidence/final/ci-50768121385/backend-tests.txt) / [96.36%](docs/evidence/final/ci-50765206460/frontend-tests.txt) / [98.04%](docs/evidence/final/ci-50765206460/ml-tests.txt)          |
| Fuzzed requests returning 5xx                      | [0 of 13,522](docs/evidence/final/ci-50765206460/k6-smoke.txt)                                                                                                                                        |
| Chaos drill / restore drill                        | [15/15 checks](docs/evidence/final/ci-50765206460/chaos.txt) / [21 collections identical](docs/evidence/final/ci-50765206460/backup-restore-drill.txt)                                                |
| Suppressions / test skips                          | [0 / 0](docs/evidence/final/suppressions-and-skips.txt)                                                                                                                                               |

## Stack

- **Frontend**: React 19, Vite, Tailwind CSS, React Router, TanStack Query, React Hook Form + Zod, Recharts (JavaScript only)
- **Backend**: Node.js 22 (ESM), Express, MongoDB + Mongoose (Replica Set transactions), Redis, BullMQ, JWT (access in memory + rotating httpOnly refresh cookie), Socket.IO
- **ML Service**: Python FastAPI, pandas, numpy, scikit-learn, xgboost
- **Infrastructure**: Docker Compose, GitHub Actions

## 5-Minute Local Run

### Option A: Docker Compose (Recommended)

```bash
cp .env.example .env
docker compose up --build
```

Services:

- Web UI: `http://localhost:5173`
- Backend API: `http://localhost:4000` (`/healthz` liveness, `/ready` readiness)
- ML Service: `http://localhost:8000` (`/health`, `/forecast`)
- Mailpit (local email inbox): `http://127.0.0.1:8025`

Password reset emails sent by the API in Compose land in Mailpit: request a reset on the sign-in page, open `http://127.0.0.1:8025`, and follow the link. Mailpit is for local development only and is not in `docker-compose.prod.yml`; production needs a real SMTP provider (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_FROM`, `SMTP_USER`, `SMTP_PASSWORD`; see [OWNER-TASKS.md](docs/OWNER-TASKS.md) and [ADR-054](docs/adr/054-password-reset-email-over-smtp.md)). Without `SMTP_HOST` the API sends no email and only logs that a reset was requested.

### Option B: Local Development

1. **Prerequisites**: Node.js 22+, Python 3.12+, MongoDB 7+ (configured as replica set `rs0`), Redis 7+.
2. **Environment**:
   ```bash
   cp .env.example .env
   ```
3. **Install dependencies**:
   ```bash
   npm install
   npm --prefix backend install
   npm --prefix frontend install
   python -m venv ml-service/.venv
   ml-service/.venv/Scripts/pip install -r ml-service/requirements.txt
   ```
4. **Download dataset & train demand forecast model (UCI Online Retail II, CC BY 4.0)**:
   ```bash
   ml-service/.venv/Scripts/python ml-service/scripts/download_online_retail_ii.py
   ml-service/.venv/Scripts/python ml-service/scripts/train_forecast.py
   ```
5. **Run services**:
   ```bash
   # Terminal 1 - ML Service
   uvicorn app.main:app --app-dir ml-service --port 8000

   # Terminal 2 - Backend API
   npm --prefix backend run dev

   # Terminal 3 - Frontend
   npm --prefix frontend run dev
   ```

### Deploying: supplier documents need persistent storage

Supplier documents are written to the API's `UPLOAD_DIR` (default `./uploads`); only the record is in MongoDB. `docker-compose.prod.yml` mounts the named volume `uploads_data` at `/app/uploads`. On Render, `render.yaml` points `UPLOAD_DIR` at `/tmp/uploads`, which Render wipes on every deploy and restart: **attach a persistent disk** to the API service and set `UPLOAD_DIR` to its mount path, or files will be lost. A document whose file is gone answers `404 DOCUMENT_FILE_MISSING` and can be uploaded again. With more than one API instance, use shared storage.

## Scripts

Run every gate below in one go with **`npm run verify`** (prints `PASS`/`FAIL` per gate; `npm run verify -- lint typecheck` runs a subset).

| Gate                                                                                                                                           | Command                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Formatting                                                                                                                                     | `npm run format:check`                                                                                                                                                        |
| Lint (ESLint + sonarjs, cognitive complexity ≤ 12, 0 warnings)                                                                                 | `npm run lint`                                                                                                                                                                |
| Strict types (`checkJs`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noPropertyAccessFromIndexSignature`) | `npm run typecheck`                                                                                                                                                           |
| Backend layering / cycles                                                                                                                      | `npm run layer-check` · `npm run circular-check`                                                                                                                              |
| Docs links, anchors and `path::symbol` citations                                                                                               | `npm run docs:check`                                                                                                                                                          |
| No closed value set (roles, statuses, carriers) defined twice                                                                                  | `npm run shared:check`                                                                                                                                                        |
| Purpose comment in every source file                                                                                                           | `npm run purpose:check`                                                                                                                                                       |
| Unused files / exports / deps                                                                                                                  | `npm run knip`                                                                                                                                                                |
| Duplication < 2%                                                                                                                               | `npm run dup`                                                                                                                                                                 |
| Production dependency audit (0 high/critical)                                                                                                  | `npm run audit:prod` · `pip-audit -r ml-service/requirements.txt`                                                                                                             |
| OpenAPI spec (regenerate after route/schema changes)                                                                                           | `npm run openapi`                                                                                                                                                             |
| Backend tests + coverage (all `src` ≥ 97% lines with the Redis suite, ≥ 95% without; each service glob ≥ 97%)                                  | `npm --prefix backend run test:coverage`                                                                                                                                      |
| Backend mutation (Stryker, break 95)                                                                                                           | `npm --prefix backend run test:mutation`                                                                                                                                      |
| Backend Redis / concurrency suites                                                                                                             | `npm --prefix backend run test:redis` · `test:concurrency`                                                                                                                    |
| Frontend tests + coverage (all `src` ≥ 95% lines, ≥ 90% branches)                                                                              | `npm --prefix frontend run test:coverage`                                                                                                                                     |
| Frontend mutation (Stryker on `api/` + `hooks/`, break 90)                                                                                     | `npm --prefix frontend run test:mutation`                                                                                                                                     |
| Frontend bundle budget                                                                                                                         | `npm --prefix frontend run build && npm run bundle:check`                                                                                                                     |
| Frontend E2E + axe                                                                                                                             | `npm --prefix frontend run test:e2e` (beside a running Compose stack: `E2E_API_PORT=4100 E2E_WEB_PORT=5273 E2E_ML_PORT=8100`; ports already in use are refused, never reused) |
| ML lint / strict types                                                                                                                         | `cd ml-service && ruff check app scripts && mypy app`                                                                                                                         |
| ML tests + coverage (≥ 97%)                                                                                                                    | `cd ml-service && pytest tests --cov=app --cov-fail-under=97`                                                                                                                 |
| ML mutation (mutmut on the feature and model modules, ≥ 90% killed)                                                                            | `cd ml-service && mutmut run && python ../scripts/ml/mutmut_score.py --floor 90` (Linux; on Windows `scripts/ml/mutmut_in_docker.sh 90 out.txt`)                              |

## Architecture & Decisions

Three services share one repository:

- **API + worker** (`backend/`, Node/Express, MongoDB, Redis/BullMQ). It is a modular monolith in which each module has routes → controller → service → repository → model, and the layering is enforced by dependency-cruiser. Multi-collection writes run in one Mongo transaction. Side effects leave through a transactional outbox processed idempotently by the worker.
- **Web app** (`frontend/`, React + React Query). An in-memory access token with a single refresh, and permission-filtered UI.
- **ML service** (`ml-service/`, FastAPI). SHA-256-verified model registry and versioned `/v1` inference API.

Error codes, branded ids, domain value sets and the ML contracts are defined once in `shared/`, the `@supplychainx/shared` package that backend and frontend depend on and the ML service reads as JSON (ADR-026).

- [Contributing & Quality Gates](CONTRIBUTING.md)
- [Architecture Overview](docs/architecture.md)
- [Quality Baseline](docs/quality/baseline.md) & [Type Escapes](docs/quality/type-escapes.md)
- [Operations Runbook](docs/runbook.md)
- [ADR-001: Modular Monolith](docs/adr/001-modular-monolith.md)
- [ADR-002: Multi-Tenancy & Org Scoping](docs/adr/002-multi-tenancy.md)
- [ADR-003: Integer Money (Paise) & Quantities](docs/adr/003-money-and-quantities.md)
- [ADR-004: SHA-256 Verified Model Registry](docs/adr/004-model-registry.md)
- [ADR-005: Transactional Outbox & BullMQ Queues](docs/adr/005-outbox-and-queues.md)
- [ADR-006: Realtime Notifications (Socket.IO)](docs/adr/006-realtime-notifications.md)
- [ADR-007: HTTP Idempotency Keys](docs/adr/007-idempotency-keys.md)
- [ADR-008: ML Delivery Delay Risk Model](docs/adr/008-ml-delivery-delay.md)
- [ADR-009: ML Inventory Anomaly Model](docs/adr/009-ml-inventory-anomaly.md)
- [ADR-010: Performance Optimization](docs/adr/010-performance-optimization.md)
- [ADR-011: Layering & Dependency-Cruiser](docs/adr/011-layering-and-depcruise.md)
- [ADR-012: Unified Error Model & Boundary](docs/adr/012-error-model-and-boundary.md)
- [ADR-013: Strict checkJs Typing Policy](docs/adr/013-typing-policy.md)
- [ADR-014: Frontend Data Layer & Boundaries](docs/adr/014-frontend-data-layer.md)
- [ADR-015: ML Typing, Ruff C901 & /v1 API](docs/adr/015-ml-typing-and-versioning.md)
- [ADR-016: k6 Smoke Warm-Up & Latency Budget](docs/adr/016-k6-smoke-latency-budget.md)
- [ADR-017: Strict Compiler Flags & Branded Identifiers](docs/adr/017-strict-types-and-branded-ids.md)
- [ADR-018: Money, Quantity & DateRange Value Objects](docs/adr/018-domain-value-objects.md)
- [ADR-019: Shared Error-Code Catalog](docs/adr/019-error-code-catalog.md)
- [ADR-020: Zod ↔ Pydantic ML Contract Parity](docs/adr/020-ml-contract-parity.md)
- [ADR-021: Frontend Form ↔ API Schema Parity](docs/adr/021-frontend-form-schema-parity.md)
- [ADR-022: OpenAPI from Routes & Zod](docs/adr/022-openapi-from-zod.md)
- [ADR-023: Code-Health Gates](docs/adr/023-code-health-gates.md)
- [ADR-024: Coverage, Mutation & Bundle Gates](docs/adr/024-coverage-mutation-and-bundle-gates.md)
- [ADR-025: Atomic Writes & ML Immutability](docs/adr/025-transactions-and-ml-immutability.md)
- [OpenAPI spec (generated)](docs/openapi.json)
- [Owner actions (settings only the repository owner can change)](docs/quality/owner-actions.md)
- [Quality before and after the 97-98 programme](docs/quality/after.md) (baseline: [before.md](docs/quality/before.md); earlier programme: [previous-programme.md](docs/quality/previous-programme.md))

## How It Works: Automated Low-Stock Reorder (Workflow A)

When an outbound inventory movement drops stock at or below a product's `reorderPoint`, the transactional outbox, BullMQ worker, Classic ML forecast service, and Socket.IO realtime layer coordinate effectively-once creation of a human-reviewed `DRAFT` requisition:

```mermaid
sequenceDiagram
    actor User as Inventory Manager
    participant API as Express API
    participant Mongo as MongoDB Replica Set
    participant Queue as Redis + BullMQ
    participant Worker as SupplyChainX Worker
    participant ML as FastAPI ML Service

    User->>API: POST /api/v1/inventory/movements (issue)
    API->>Mongo: Begin Transaction
    API->>Mongo: Update InventoryBalance & create StockMovement
    API->>Mongo: Insert OutboxEvent (inventory.low_stock)
    API->>Mongo: Commit Transaction (atomic outbox)
    API-->>User: 201 Created
    Worker->>Mongo: Poll PENDING OutboxEvents
    Worker->>Queue: Enqueue job with eventKey
    Queue->>Worker: Deliver inventory.low_stock job
    Worker->>ML: POST /forecast (SKU history + leadTimeDays)
    ML-->>Worker: Forecasted demand + bounds
    Worker->>Mongo: Begin Tx (ProcessedJob idempotencyKey + DRAFT Requisition + Notification)
    Worker->>Mongo: Commit Tx (never auto-approved)
    Worker->>Queue: Publish notification to Redis Pub/Sub
    API-->>User: Socket.IO notification:created (org room)
```
