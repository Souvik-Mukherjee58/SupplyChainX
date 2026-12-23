# Chaos drill: Redis down, ML service down, MongoDB step-down

`scripts/chaos/chaos.sh` runs against the Compose stack in the `chaos` CI job, and its output is kept as the `chaos-drill` artifact. Each scenario must degrade gracefully (no 5xx other than a retryable 503) and recover without a restart.

| Scenario                            | Expected while degraded                                                                                                                            | Expected after recovery                                         | Code that makes it so                                                                                                                 |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Redis stopped for longer than 15 s  | `/health` 200, `/ready` 503, reads 200, writes 201 (events stay PENDING in the outbox)                                                             | `/ready` 200 without restarting the API; the outbox drains to 0 | `backend/src/config/redis.js::redisRetryDelay` keeps reconnecting (it used to give up after about 5.5 s); the rate limiter fails safe |
| ML service stopped                  | `/ready` 200 `degraded` (`ml: down`), stock reads and writes unaffected, forecasts fail with a clean 5xx-free answer (200 fallback or 502/503/504) | `/ready` 200 `ready`                                            | ML calls time out and map to catalogued errors                                                                                        |
| MongoDB primary forced to step down | Only 200, 201 or 503 with `Retry-After` while the election runs                                                                                    | Writes return 201 again                                         | Transient driver errors map to 503 `SERVICE_UNAVAILABLE` (`backend/tests/unit/error-handler-transient.test.js`)                       |

Regression tests for the two bugs the drill exposed:

- [redis-retry-before-fix.txt](../evidence/phase4/redis-retry-before-fix.txt): the client gave up reconnecting after 10 attempts.
- [transient-db-errors-before-fix.txt](../evidence/phase4/transient-db-errors-before-fix.txt): failover errors were opaque 500s.

Known limit: if Redis is unreachable when the API starts, `/ready` and rate limiting recover once Redis returns, but the API's queue handle (and an in-process worker) need a restart. A separate worker reconnects by itself.
