# Runbook: outbox lag (`OutboxLagHigh`)

**Meaning.** The oldest PENDING outbox event is older than 30 s, so background work (reorder drafts, anomaly checks) is not being picked up.

**First checks**

1. Is a worker running? With `WORKER_IN_PROCESS=true` (free tier) it lives inside the API process; otherwise check the `worker` service.
2. Is Redis up? The relay cannot enqueue without it. Events wait as PENDING and nothing is lost ([chaos.md](chaos.md)).
3. Is one aggregate parked? An aggregate with a DEAD_LETTER event holds its later events back on purpose ([ADR-029](../adr/029-outbox-per-aggregate-ordering.md)). Check `supplychainx_dlq_size{status="PENDING"}` and [dead-letter-queue.md](dead-letter-queue.md).

**Mitigation**

- Restart the worker; the relay re-polls PENDING events and the consumer is idempotent.
- Replay the dead letter that parks the aggregate.

**Recovery check.** `supplychainx_outbox_lag_seconds` falls back under 30.

**Proof the alert works.** `ops/prometheus/tests/slo.rules.test.yml` (45 s for five minutes pages, 20 s does not).
