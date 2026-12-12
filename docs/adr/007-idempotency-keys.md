# ADR-007: HTTP Idempotency Keys for Money and Stock Mutations

## Status

Accepted

## Context

Retrying browser or client POST requests on network timeouts for inventory movements, procurement requisitions, PO conversion, goods receipts, or shipment creation can otherwise cause double-deducted inventory, duplicate shipments, or duplicated financial obligations (`paise`).

## Decision

1. **`idempotencyKeyMiddleware` (`backend/src/middleware/idempotencyKey.js`)**: Attached to state-changing POST endpoints (`inventory/movements`, `procurement/requisitions`, `requisitions/:id/convert-to-po`, `purchase-orders/:id/receive`, `shipments`).
2. **Scoped Uniqueness & Payload Digest**: Records are keyed uniquely by `{ orgId, key, method, path }` with a deterministic `canonicalJSON` SHA-256 `requestHash` and 24-hour TTL index.
3. **Replay vs `422` Conflict**:
   - Same `Idempotency-Key` + identical payload hash returns the stored HTTP status and response JSON immediately (`X-Idempotency-Replayed: true`).
   - Same `Idempotency-Key` + different request body returns **`422 UNPROCESSABLE ENTITY`** (`IDEMPOTENCY_KEY_CONFLICT`).
   - Concurrent in-flight request with the same key returns `409 IDEMPOTENCY_IN_PROGRESS`.

## Consequences

- Safe client retries without duplicate inventory/money ledger effects, while protecting against accidental key reuse across distinct requests.

