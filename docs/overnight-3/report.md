# Overnight 3: report

Branch `build/sde3-code-9b`, from origin/main `20d83aa`. Brief: items H1 to H7. Baseline: [baseline.md](baseline.md). Decisions taken without the owner: [decisions.md](decisions.md) (E0 to E14). Blockers and observations: [blockers.md](blockers.md). Independent review: [review.md](review.md).

## Items

| Item                                    | Status                                                                             | Commits                                                                                            | Evidence                                                                                                                                                                                                                                                                                                               | Tests                                                                                                                                                                                                                                              |
| --------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H1 Reorders at a service-level quantile | **Partial**: service level met in every stratum; stock target met in 1 of 4 strata | `6ab92dc` (tests first), `752b2f1` (ML), `ab7b1e4` (backend), `e0e5035` (docs)                     | [summary](../evidence/sde3-9b/H1-summary.md), [before](../evidence/sde3-9b/H1-before.md), [after](../evidence/sde3-9b/H1-after.md), [failing tests](../evidence/sde3-9b/H1-test-before.txt), [backend failing](../evidence/sde3-9b/H1-backend-before.txt), ADR-044                                                     | `ml-service/tests/test_reorder_policy_heldout.py`, `test_lead_time_quantile.py`; `backend/tests/integration/reorder-service-level.test.js`, `tests/unit/reorder-policy.test.js`, `reorder-settings-schema.test.js`, `receive-goods-schema.test.js` |
| H2 Idempotency-Key leases (A11)         | Fixed                                                                              | `85a22ec`, `d5c85d3`, `35fe6ea`; review fixes in `e3cc55b`                                         | [before](../evidence/sde3-9b/H2-before.txt), [after](../evidence/sde3-9b/H2-after.txt), ADR-045                                                                                                                                                                                                                        | `idempotency-lease.test.js`, `idempotency-store.test.js`, `idempotency-settle.test.js`                                                                                                                                                             |
| H3 Shipment updates (A13)               | Fixed                                                                              | `9160469`, `b463f76`                                                                               | [before](../evidence/sde3-9b/H3-before.txt), [after](../evidence/sde3-9b/H3-after.txt), ADR-046                                                                                                                                                                                                                        | `shipment-updates.test.js`, `tests/unit/shipment-state-machine.test.js` (Stryker 100%)                                                                                                                                                             |
| H4 ML client deadline and errors (A15)  | Fixed                                                                              | `ec31b55`, `9b37005`                                                                               | [before](../evidence/sde3-9b/H4-before.txt), [after](../evidence/sde3-9b/H4-after.txt), ADR-047                                                                                                                                                                                                                        | `ml-client-deadline.test.js`; promtool test for the widened alert                                                                                                                                                                                  |
| H5 A12, A14, A16                        | Fixed                                                                              | A12 `a78f649`, `b6367a7`; A14 `3d0cb1a`, `0e3f89a`; A16 `457ab18`, `60568b8`                       | [A12 before](../evidence/sde3-9b/H5-A12-before.txt) / [after](../evidence/sde3-9b/H5-A12-after.txt), [A14 before](../evidence/sde3-9b/H5-A14-before.txt) / [after](../evidence/sde3-9b/H5-A14-after.txt), [A16 before](../evidence/sde3-9b/H5-A16-before.txt) / [after](../evidence/sde3-9b/H5-A16-after.txt), ADR-048 | `audit/a12-dead-letter-after-commit.test.js`, `audit/a14-rate-limits.test.js`, `ml-service/tests/test_registry_atomicity.py`                                                                                                                       |
| H6 Flaky chaos and e2e                  | Fixed                                                                              | `e558ea3`, `cef102f`, temporary `56cfefd` removed in `aecf0ff`; bounded loop finished in `e3cc55b` | [before](../evidence/sde3-9b/H6-chaos-before.txt), [after](../evidence/sde3-9b/H6-chaos-after.txt), ADR-049                                                                                                                                                                                                            | `tests/unit/db-failover-bounds.test.js`; 10 repeats of each job (below)                                                                                                                                                                            |
| H7 Independent review                   | Fixed (high and medium); 12 lows recorded                                          | `b14ebc7` review and tests first, `e3cc55b` fixes                                                  | [review](review.md), [before](../evidence/sde3-9b/H7-before.txt), [after](../evidence/sde3-9b/H7-after.txt)                                                                                                                                                                                                            | `idempotency-settle.test.js`, `db-failover-bounds.test.js`                                                                                                                                                                                         |

### H1 result (held-out SKUs and weeks, target 95% cycle service)

The held-out set is 240 SKUs never used to fit the point or quantile policy, weeks 79 to 104.

| Stratum      | Old rule: service / stock | Quantile: service / fill / stock | Simple rule at the same service (z tuned on these weeks): stock | Stock vs simple rule |
| ------------ | ------------------------- | -------------------------------- | --------------------------------------------------------------- | -------------------- |
| slow         | 59.7% / 9.0               | 92.1% / 69.6% / 81.1             | 78.7                                                            | +3.0%                |
| medium       | 43.3% / 19.8              | 93.1% / 79.1% / 177.6            | 180.8                                                           | −1.8%                |
| fast         | 23.7% / 29.4              | 93.7% / 92.2% / 510.5            | 508.2                                                           | +0.5%                |
| intermittent | 77.7% / 9.4               | 95.5% / 77.8% / 117.9            | 113.9                                                           | +3.5%                |

- **Service within 3 points of the target:** met in every stratum. Slow is at the edge (92.1%).
- **No more stock than the simple rule at the same service:** not met for slow, fast and intermittent SKUs. The comparison rule has its z tuned on the held-out weeks themselves, so it uses hindsight.
- **Selected methods:** chosen on calibration data by a rule fixed beforehand (E3): the normal rule for slow, medium and fast SKUs, and the Markov bootstrap for intermittent ones, as the brief requires a zero-aware method there. The forecast-error method would have saved a third of medium-SKU stock, but it over-covered on calibration (98.2%) and was dropped by the rule.

### H6 repeats

| Run                                                                                        | Code                                       | chaos       | e2e         |
| ------------------------------------------------------------------------------------------ | ------------------------------------------ | ----------- | ----------- |
| [51614058161](https://github.com/Souvik-Mukherjee58/SupplyChainX/actions/runs/51614058161) | `56cfefd` (H6 first version)               | 10/10 green | 10/10 green |
| [51617960463](https://github.com/Souvik-Mukherjee58/SupplyChainX/actions/runs/51617960463) | `e3cc55b` (final code, after review fixes) | 10/10 green | 10/10 green |

**Root causes:**

- **Chaos (product):** during a MongoDB step-down a request could outlive the drill's 10 s client timeout. Server selection waited 30 s, and the driver's transaction retries ran up to 120 s.
- **e2e (test):** a substring locator collided with timestamps embedded in seeded names.

No time limit, retry count or sleep was changed.

## Final CI

Final code run [51617960453](https://github.com/Souvik-Mukherjee58/SupplyChainX/actions/runs/51617960453) on `e3cc55b`: all 16 jobs succeeded. Those are lint-typecheck-audit, backend-tests (coverage floor), backend-redis-integration, frontend-tests, ml-tests, prometheus-rules, concurrency-10x, e2e, chaos, backup-restore-drill, compose-smoke, k6-smoke, docker-build, and backend, frontend and ML mutation. The last commit's run is listed below.

**Final run** [51619955882](https://github.com/Souvik-Mukherjee58/SupplyChainX/actions/runs/51619955882) on `aecf0ff` (final code, temporary workflow removed):

| Job                       | Result  |
| ------------------------- | ------- |
| lint-typecheck-audit      | success |
| backend-tests             | success |
| backend-redis-integration | success |
| frontend-tests            | success |
| ml-tests                  | success |
| prometheus-rules          | success |
| concurrency-10x           | success |
| e2e                       | success |
| chaos                     | success |
| backup-restore-drill      | success |
| compose-smoke             | success |
| k6-smoke                  | success |
| docker-build              | success |
| backend-mutation          | success |
| frontend-mutation         | success |
| ml-mutation               | success |

This report is committed after that run. Its own commit changes docs only.

Every push on this branch was green in CI: runs 51600035903 (H1), 51605006678 (H2), 51607092536 (H3), 51609317919 (H4), 51612096330 (H5), 51614057962 (H6), 51617960453 (H7). No job failed once and passed on re-run during this work, so no flaky run is recorded in blockers.md.

**Final local gates** ([log](../evidence/sde3-9b/final-gates.txt)): all static checks pass. Test counts:

| Suite       | Tests |
| ----------- | ----- |
| backend     | 978   |
| concurrency | 9     |
| frontend    | 302   |
| ML          | 205   |

All backend suites ran against MongoDB 7.0.14.

## Existing tests changed, and why

Every assertion that still applies was kept.

| Test                                                               | Change                                                                                                                                                    | Why                                                       |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `backend/tests/unit/domain-services.test.js`                       | `computeSuggestedReorderQty` replaced by `computeOrderUpToQty`. Kept: round-up and quantity 13. Removed: the safety-stock default and the at-least-1 rule | H1 replaces the formula (E5, E8)                          |
| `backend/tests/integration/reorder-cold-start.test.js`             | ML mock gains `leadTimeDemand`; asserted quantity 38 kept                                                                                                 | The real ML now sends the quantile (E8)                   |
| `backend/tests/integration/workflowA-notifications-socket.test.js` | ML mock gains `leadTimeDemand`; quantity 24 and every other assertion kept; title and comment name the quantile                                           | E8                                                        |
| `backend/tests/contracts/ml-contract-parity.test.js`               | Sample response gains `leadTimeDemand`                                                                                                                    | Contract gained a field (E8)                              |
| `backend/tests/contracts/form-schema-parity.test.js`               | `product.serviceLevel: api-only` listed                                                                                                                   | The override is set by API only (E8)                      |
| `backend/tests/integration/dlq-and-workflows.test.js`              | Shipment PATCH sends the current version                                                                                                                  | H3 requires it (E10)                                      |
| `frontend/e2e/workflow-c-anomaly.spec.js`                          | Balance locator matches the cell exactly                                                                                                                  | Root cause of the e2e flake (E13)                         |
| `backend/tests/integration/reliability-and-observability.test.js`  | Session double implements the explicit transaction API                                                                                                    | `withTransaction` no longer calls the driver's loop (E14) |
| `backend/stryker.config.mjs` (config, not a test)                  | `shipmentStateMachine.js` added to the mutated files                                                                                                      | Widens mutation coverage (E10)                            |
| `ops/prometheus/rules/slo.rules.yml` (rule, not a test)            | `MlPredictionErrors` counts `bad_response` too, with a new promtool case                                                                                  | Widens the alert (E11)                                    |

## Decisions taken without the owner

All are in [decisions.md](decisions.md):

- **E0:** heavy Docker suites run in CI only.
- **E1 to E8:** H1 evaluation data, metric, selection rule, the stock-gap test, no 1-unit orders, the lead-time default, history fallback and a year of history, and the changed tests.
- **E9:** H2 lease length, user scope and migration.
- **E10:** H3 version required with no compatibility window, and status codes.
- **E11:** H4 meaning of "schema-invalid", codes and retries.
- **E12:** H5 replay semantics, sign-up limit, lock parameters.
- **E13:** H6 root causes and how the repeats run (a push-triggered matrix, because GitHub dispatches only workflows on the default branch).
- **E14:** H7 fixes.

## Open items

- **H1 stock target.** At the same service, the quantile policy holds 3.0% (slow), 0.5% (fast) and 3.5% (intermittent) more stock than a simple safety-stock rule whose z was tuned on the evaluation weeks. The test guards this gap at 4%; it does not claim the target. On this data no candidate chosen in advance beat the simple rule beyond noise, except the forecast-error method for medium SKUs, which the pre-set tolerance excluded.
- **H1 lead times** are per supplier, not per supplier-product pair; the codebase has no pair-level lead time. Products without a usable lead time use 14 days and are flagged.
- **H2 residual risk.** A process crash after a request commits but before its key's record is written can let a retry after the 120 s lease run the work again. Any lease-based key has this risk (ADR-045). A completed record whose write failed now keeps retrying (R2).
- **Review lows R4 to R15** are recorded in [review.md](review.md) and not fixed. Among them:
  - R4: protection periods over 400 days fall back to the history rule;
  - R6, R7: weekly-series edges in the quantile inputs;
  - R8, R9: duplicate publishes on concurrent or unnecessary replays;
  - R10: legacy keys honoured org-wide for 24 h after deploy;
  - R11, R12: registry stale-lock and partial-save edges;
  - R13: reorder settings visible only with `org:read`;
  - R14: shipment PATCH now requires a version, a breaking change for external clients;
  - R15: the in-memory, per-instance sign-up limiter.
- **Local only:** the 200-movement concurrency test times out on this laptop under coverage with Redis, also on origin/main (blockers.md). It passes in CI.
- **API changes** (backward compatible unless noted):
  - requisitions gain `reorderPlan`;
  - products gain an optional `serviceLevel`;
  - new `GET/PATCH /procurement/reorder-settings`;
  - the ML forecast takes optional `serviceLevel` and `protectionDays` and returns a nullable `leadTimeDemand`;
  - two users of one org no longer share Idempotency-Keys;
  - a 409 in-progress carries `Retry-After`;
  - shipment PATCH requires `version` (breaking for clients that omitted it);
  - bad ML answers are 502 instead of 400 or 200.
