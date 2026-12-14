# ADR-010: Performance Optimization of Dashboard & Inventory Reads (B3)

- **Status**: Accepted
- **Date**: 2026-12-12
- **Commits**: Before `9f28141` (Run `48979805095`) -> After `0d1b52a` (Run `48980999575`)

## Context & Profiling Evidence

Using `grafana/k6` (`loadtests/smoke.js` and `loadtests/load.js`), MongoDB `.explain('executionStats')`, and Node `--cpu-prof` against the seeded 200,000-movement / 10,000-balance / 2,000-SKU synthetic org:

1. **Slowest Read Endpoints**:
   - `GET /api/v1/dashboard/summary` had the worst read latency in both smoke (`avg=541.60ms`, `p95=762.12ms`) and load (`avg=1.11s`, `p95=1.89s`). MongoDB explain showed its low-stock `$lookup` -> `$unwind` -> `$expr` pipeline across `InventoryBalance` took `executionTimeMillis=228ms` per request (`totalDocsExamined=10000`) while running twice per request alongside an uncached total-value aggregation.
   - `GET /api/v1/inventory/balances?page=1&limit=20` was second worst (`smoke p95=534.35ms`, `load p95=1.31s`, isolated `avgMs=136.11ms`). `findBalances` fetched all `10,000` documents (`totalDocsExamined=10000`), ran Mongoose `.populate()` over all 10,000 rows, materialized JS objects, and called `.slice()` in Node memory. `--cpu-prof` top hot frames were `getModelsMapForPopulate` (`132` samples), `mongoose/lib/helpers/get.js` (`71`), `assignRawDocsToIdStructure` (`48`), `lookupLocalFields` (`47`), `bson` deserialization (`124` combined), and GC (`159` samples).

## Decision

1. **DB-Level IXSCAN Pagination (`inventory/model.js`, `repository.js`, `service.js`)**:
   - Added compound index `InventoryBalance.index({ orgId: 1, updatedAt: -1 })`.
   - Moved `.sort({ updatedAt: -1 }).skip(skip).limit(limit)` and `countDocuments` into MongoDB in `findBalancesPaginated` (using a bounded aggregation `$facet` only when `lowStockOnly=true`), hydrating only `limit` (20) rows instead of 10,000.
2. **Single-Pass Lean Projection + Tenant Redis Hash Cache (`dashboard/repository.js`, `cache.js`)**:
   - Replaced the two `InventoryBalance` aggregations + `$lookup` with parallel lean projections (`select('productId quantity totalValuePaise')` + `Product.select('reorderPoint')`) and one single O(N) pass in `computeInventoryMetrics`.
   - Added a fail-open 15-second Redis Hash cache (`scx:dash:<orgId>`, field `<months>`) invalidated atomically (`DEL scx:dash:<orgId>`) for the mutating org only.

## Cache Keyspace, TTL & Invalidation Rule (F5)

- **Key & Field**: Hash key `scx:dash:<orgId>`, field `<months>` (default `6`), serialized JSON summary.
- **Maximum Stale Bound**: Every `HSET` is paired with `EXPIRE scx:dash:<orgId> 15`. Even if a background worker mutates stock or supplier stats outside the API process, stale reads never exceed **15 seconds**.
- **Tenant Isolation**: Deletion targets only `scx:dash:<mutatingOrgId>`; all sibling tenant hashes remain cached untouched.
- **Invalidated Synchronously After Controller Commit On**:
  - `POST /api/v1/inventory/movements` (`receipt`, `issue`, `transfer`, `adjustment`)
  - `POST /api/v1/procurement/requisitions/:id/convert-to-po`
  - `POST /api/v1/procurement/purchase-orders/:id/receive` and `/close`
  - `PATCH`/`DELETE /api/v1/products/:id`, `PATCH`/`DELETE /api/v1/suppliers/:id`, and `POST /api/v1/shipments/:id/track` (supplier delivery stats)

## Measured Before vs After Comparison

- **`inventory.listBalances(p1, 20)` micro-benchmark & explain**:
  - `totalDocsExamined`: `10,000` (`43ms`) -> **`20`** (`0ms`, IXSCAN)
  - Latency (`profileSlowest.js`): `avg 136.11ms` (`p95 273.23ms`) -> **`avg 6.60ms`** (`p95 14.57ms`, **20.6x faster**)
- **`loadtests/smoke.js` (5 VUs, 1m)**:
  - `GET /api/v1/dashboard/summary` p95: `762.12ms` -> **`165.97ms`** (**4.6x faster**)
  - `GET /api/v1/inventory/balances` p95: `534.35ms` -> **`77.62ms`** (**6.9x faster**)
  - Aggregate RPS: `14.42/s` -> **`72.87/s`** (**5.05x throughput**)
- **`loadtests/load.js` (15 VUs, 2m)**:
  - `GET /api/v1/dashboard/summary` p95: `1.89s` -> **`245.34ms`** (**7.7x faster**)
  - `GET /api/v1/inventory/balances` p95: `1.31s` -> **`182.18ms`** (**7.2x faster**)
  - Aggregate `http_req_duration` p95: `1.61s` -> **`218.46ms`**, RPS: `15.41/s` -> **`122.47/s`** (**7.95x throughput**)

## Consequences

- **Positive**: 5x–8x system-wide RPS increase on identical hardware, eliminating V8 GC/populate stalls and keeping `0.00%` error rate up to 90 VUs.
- **Trade-off**: `workers` executing background PO/supplier changes rely on the 15s TTL if a mutation skips an API controller (acceptable bounded eventual consistency for overview metrics, zero staleness on all interactive UI writes).
