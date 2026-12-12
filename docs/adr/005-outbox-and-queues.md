# ADR-005: Transactional Outbox and BullMQ Worker Queues

## Status

Accepted

## Context

Background workflows (low-stock auto-reorder and stock-movement anomaly scoring) must never miss an event if the process crashes after committing a stock mutation, nor apply duplicate side effects (double draft requisitions or duplicate alerts) when BullMQ retries or delivers a job more than once.

## Decision

1. **Transactional Outbox (`OutboxEvent`)**: Write domain events (`inventory.low_stock`, `inventory.anomaly_check`) inside the same MongoDB replica-set transaction as the `StockMovement` and `InventoryBalance` mutation (`backend/src/modules/inventory/service.js`).
2. **Idempotent Execution Ledger (`ProcessedJob`)**: Every BullMQ job executes via `executeIdempotently` (`backend/src/queues/processor.js`) inside a MongoDB transaction keyed by deterministic `idempotencyKey`. If a worker dies before commit, MongoDB rolls back both side effects and the ledger; if killed after commit but before BullMQ ack, replay sees the committed `ProcessedJob` and no-ops cleanly.
3. **Retries, Backoff, & Dead-Letter Queue (`DeadLetterRecord`)**: BullMQ configures 3 attempts with exponential backoff (`2000ms` base). Exhausted jobs persist into MongoDB (`DeadLetterRecord`) and `supplychainx-dlq`, inspectable and safely replayable (`POST /api/v1/dlq/:id/replay`) with tenant isolation.

## Consequences

- Effectively-once workflow execution across API -> Outbox -> Redis/BullMQ -> Worker restarts and crash recovery.
- Requires MongoDB replica set (`rs0`) for multi-document ACID transactions in both API and worker processes.

