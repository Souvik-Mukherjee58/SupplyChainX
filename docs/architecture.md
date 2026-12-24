# SupplyChainX AI — Production Architecture (B9)

## 1. C4 Context Diagram

```mermaid
flowchart LR
  Users["Tenant Users\n(Owner, Managers, Analyst)"] -->|HTTPS REST & Socket.IO| Web["Web Proxy / SPA (Nginx + React)"]
  Dev["Operators / Prometheus"] -->|Internal /metrics + X-Metrics-Token| API["SupplyChainX Platform"]
  Web --> API
  API -->|ACID Replica Set| Mongo[("MongoDB Atlas (rs0)")]
  API -->|BullMQ + Rate Limits + Hash Cache| Redis[("Managed Redis")]
  ML["FastAPI ML Service"] -->|Verified SHA-256 Registry| Registry[("Model Artifacts + active.json")]
```

## 2. C4 Container Diagram

```mermaid
flowchart TB
  Browser["Browser (React + Vite + RHF + Zod + Recharts)\nIn-memory JWT + Refresh Cookie"]
  Nginx["Web Container (Nginx 1.27 non-root :8080)\nServes static SPA & proxies /api + /socket.io"]
  API["API Container (Node 22 Express ESM non-root :4000)\nZod Validation, RBAC Matrix, Prom Metrics, Idempotency-Key"]
  Worker["Worker Container (Node 22 BullMQ non-root)\nOutbox Relay + Retries/Backoff + DLQ Replay + Redis Pub/Sub"]
  ML["ML Container (Python 3.12 FastAPI + uvicorn non-root :8000)\nXGBoost/RF/Logistic/RobustZ + PSI Drift + /metrics"]
  Mongo[("MongoDB 7 Replica Set (rs0)\norgId-scoped Collections + OutboxEvent + AuditLog")]
  Redis[("Redis 7\nBullMQ Queues, Socket Pub/Sub, Rate Limiter, Dashboard Hash Cache")]

  Browser -->|"HTTPS JSON + WSS"| Nginx
  Nginx -->|"/api/v1 + /socket.io"| API
  API -->|"Mongoose Tx (withTransaction)"| Mongo
  API -->|"Cache / RateLimit / Socket Adapter"| Redis
  API -->|"POST /forecast, /predict/delay (X-Request-Id, ML_TIMEOUT_MS)"| ML
  Worker -->|"Poll OutboxEvent & Idempotent Persist"| Mongo
  Worker -->|"Consume BullMQ & Publish Notifications"| Redis
  Worker -->|"POST /forecast, /predict/inventory-anomaly (X-Request-Id)"| ML
```

## 3. Event & Data Flows for Automated Workflows

- **Workflow A (Low Stock Auto-Reorder)**: Stock issue/adjustment reduces balance `<= product.reorderPoint` -> `OutboxEvent (inventory.low_stock)` written in the **same MongoDB transaction** -> Outbox relay dispatches to BullMQ -> `worker.js` executes `processLowStockReorder` idempotently (`ProcessedJob` unique key) -> calls ML `/forecast` -> ranks active suppliers by `onTimeRate` -> creates `DRAFT` requisition (`sourceEventKey` unique sparse index stops duplicates; human always approves) -> writes notification + broadcasts via Redis Pub/Sub to org Socket.IO room.
- **Workflow B (Shipment Delay Risk)**: API / tracking triggers `delayPredictor` -> sends `X-Request-Id` to ML `/predict/delay` -> calibrated XGBoost returns delay probability + feature contributions (`PredictionLog` persisted with `inputsHash`) -> high risk flags shipment `DELAYED`, lists impacted open POs, and notifies managers.
- **Workflow C (Inventory Anomaly Detection)**: Every stock movement writes `OutboxEvent (inventory.anomaly_check)` -> `worker.js` extracts rolling movement stats -> calls ML `/predict/inventory-anomaly` -> flags outlier (`robust_zscore` / `IsolationForest`) -> persists `AnomalyAlert` + notifies inventory managers.

## 4. Key Architectural Decisions

1. **Modular Monolith Backend (`backend/src/modules/<name>`)**: Preserves ACID cross-module MongoDB transactions (`inventory` + `procurement` + `audit` + `outbox`) without distributed two-phase commit overhead (ADR-001, ADR-005).
2. **Strict Multi-Tenancy (`orgId` from verified JWT only)**: Every tenant collection indexes `orgId` and scopes all queries by `orgId`; another tenant's ID yields `404` (ADR-002).
3. **Integer Minor Units (Paise) + Quantities**: All financial math uses integers and `BigInt` proportional weighted average cost calculations (ADR-003).
4. **Classic Production ML Registry (Zero Generative AI)**: Artifacts use SHA-256 verification before load, CAS `active.json` swaps, rollback, drift checks (PSI), and refuse startup on tampering (ADR-004, ADR-008, ADR-009).
5. **Measured Performance & Caching (`ADR-010`)**: `InventoryBalance` uses compound `{ orgId: 1, updatedAt: -1 }` `IXSCAN` DB pagination; dashboard aggregations use single-pass lean projections backed by 15s tenant Redis Hash caching invalidated cleanly on mutations.

## 5. Scaling Limits & Next Bottleneck (From Measured B2/B3 Numbers)

On our 4-vCPU / 15GiB Compose host (`200k` movements, `10k` balances, `2k` SKUs):

- **Steady-State Capacity (`load.js`, 15 VUs)**: **`122.47 RPS`**, aggregate `p95=218.46ms`, `0.00%` HTTP errors.
- **Stress Saturation Point (`stress.js`, 90 VUs)**: **`98.55 RPS`**, `0.00%` HTTP errors, aggregate `p95=1.03s`.
- **Next Bottleneck**: **`POST /api/v1/inventory/movements`** (`stress p95=1.66s`, `p99=2.39s`) and **`POST /api/v1/auth/login`** (`stress p95=794.74ms`). Multi-document MongoDB replica-set transactions on hot `(productId, warehouseId)` documents serialize write locks with exponential backoff retries (`maxRetries=25`), while `bcrypt.compare` consumes Node main-thread CPU under heavy login concurrency. Scaling beyond ~120 RPS sustained requires horizontal API replicas behind a load balancer plus partitioning hot high-velocity SKUs / sharded MongoDB clusters or offloading bcrypt workers.

## 6. Production Pre-Mortem (Top 5 Failure Modes & Mitigations)

| #   | Production Failure Mode                                | Blast Radius                                                  | Built-In Mitigation                                                                                                                                                                                                                       |
| --- | ------------------------------------------------------ | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **MongoDB Replica Set Failover / WriteConflict Spike** | Failed stock movements & PO receipts under high contention    | `withTransaction` jittered exponential backoff (`maxRetries=25`), atomic `findOneAndUpdate` balance upsert, `/ready` reflects DB state (`503`), zero negative stock invariant                                                             |
| 2   | **Redis Outage or Memory Eviction**                    | Rate limiter & BullMQ dispatch unavailable                    | Rate limiter fails open gracefully so API stays healthy; `OutboxEvent` stays `PENDING` in Mongo until Redis recovers (`dispatchOutboxEvents`), preserving at-least-once delivery                                                          |
| 3   | **ML Service Slow / Hung / Down**                      | Forecast & delay requests hang Node event loop or fail orders | Hard `AbortController` `ML_TIMEOUT_MS` (`5000ms`), `/forecast` falls back to last cached `PredictionLog` (`stale: true`), else clean `503 ML_SERVICE_UNAVAILABLE`; `/ready` reports ML as `degraded` (200), not a readiness failure (F10) |
| 4   | **Worker SIGKILL Mid-Batch or Poison Job**             | Duplicate PO drafts or jammed queue                           | `OutboxEvent` -> `ProcessedJob` atomic idempotency guarantees exact-once effects on crash recovery; exponential retries -> `DeadLetterRecord` + UI/API replay; `createGracefulShutdown` drains active jobs                                |
| 5   | **Artifact Tampering or Silent Model Degradation**     | Corrupt forecasts / missed shipment delays                    | Registry verifies SHA-256 on startup & load (refuses tampered weights); PSI drift monitor + `retrain_and_compare` blocks worse models; instant CAS rollback via `rollback_model.py`                                                       |
