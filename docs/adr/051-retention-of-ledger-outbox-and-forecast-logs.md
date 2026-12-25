# ADR-051: Retention of the Job Ledger, Completed Outbox Events and Forecast Logs

## Status

Accepted (overnight 4, item J5, audit-1 F28).

## Context

Three collections grew without bound:

- `ProcessedJob`, the idempotency ledger of workflow jobs. One row is written per job, forever.
- `OutboxEvent`. COMPLETED rows were never removed.
- `PredictionLog` for demand forecasts. Every interactive forecast, from any role that can read forecasts, wrote a row, including the same request repeated.

## Decision

- **Job ledger:** each row gets `expiresAt`, with a TTL index (`expireAfterSeconds: 0`). It is set to 30 days ahead when the job completes, or, for a job with an after-commit step, when that step is marked DONE. A row whose after-commit step is still PENDING has no `expiresAt` and never expires, because a redelivery needs it to retry just that step. 30 days is far longer than any BullMQ redelivery (retries span about half an hour). A DLQ replay deletes the row before it re-runs the job, so an expired row cannot cause a duplicate there either.
- **Outbox:** a partial TTL index on `updatedAt` with `partialFilterExpression: { status: 'COMPLETED' }` and 30 days' retention. PENDING, DISPATCHED and DEAD_LETTER events never expire. They are what ordering, the relay and the dead-letter queue work from. Event keys come from the records they describe (a movement, a shipment), so a key is not emitted again after 30 days.
- **Forecast logs:** an interactive forecast is not logged again when a log with the same inputs hash (product, horizon, warehouse, history length) was written in the last 24 hours. The forecast is still computed and returned. Accuracy scoring needs only one log per request and window.

## Alternatives considered

- **A partial TTL on `ProcessedJob.completedAt` that excludes PENDING:** a partial filter cannot express "not PENDING, or missing" with only equality and `$exists` on MongoDB 7.0. An explicit `expiresAt` is clearer.
- **A TTL on forecast logs:** it would delete the history that forecast accuracy is computed from.
- **A scheduled purge job:** more code and one more thing to monitor, for what TTL indexes do natively.

## Consequences

- Storage for these collections now follows activity over the retention window, not the age of the deployment.
- Ledger rows written before this change have no `expiresAt` and stay until removed by hand (`db.processedjobs.deleteMany({ expiresAt: null, postCommit: { $ne: 'PENDING' } })`).
- Two identical interactive forecasts within a day leave one log.

## Proof

`backend/tests/integration/audit/f28-bounded-growth.test.js` ([before](../evidence/sde3-95/J5-F28-before.txt), [after](../evidence/sde3-95/J5-F28-after.txt)).
