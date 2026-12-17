# Runbook: dead-letter queue growing (`DeadLetterQueueGrowing`)

**Meaning.** Jobs exhausted their retries and were dead-lettered. Each one parks its aggregate, so later events for the same stock position wait ([ADR-029](../adr/029-outbox-per-aggregate-ordering.md)).

**First checks**

1. In the app, open DLQ Admin, or call `GET /api/v1/dlq?status=PENDING`. Each record has the job name, attempts and last error.
2. Group by error: a single cause (for example, the ML service being down) explains most bursts.

**Mitigation**

- Fix the cause, then replay each record (`POST /api/v1/dlq/:id/replay`). Replay marks the outbox row completed and releases the aggregate.
- A poison job (unknown type, malformed payload) does not succeed on replay; fix the producer first.

**Recovery check.** `supplychainx_dlq_size{status="PENDING"}` stops growing and drops after the replays.

**Proof.** `ops/prometheus/tests/slo.rules.test.yml` (growth opens a ticket, a stable DLQ does not); `backend/tests/integration-redis/two-workers.test.js` (poison jobs are dead-lettered without blocking healthy work).
