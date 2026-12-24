# Overnight 3: decisions

Decisions taken without the owner: what, why, and the alternatives.

## E0. Heavy Docker suites run in CI only

- **What:** the chaos drill, Compose smoke, k6, e2e and backup drill are verified by CI on the branch. When a Redis-backed suite is needed locally it runs against a throwaway `redis:7.4.7-alpine` container on a spare port, never the Compose stack, its volumes or its databases.
- **Why:** these suites start the whole Compose stack, which has crashed WSL and filled C: on this machine before.
- **Alternatives:** run the full stack locally (risk to the owner's machine while unattended).

## E1. H1: evaluation data that no method choice used

- **What:** the held-out simulation runs on 240 SKUs outside the 160-SKU G1 sample, over weeks 79 to 104. The point-forecast policy was chosen on the G1 sample. The quantile methods and error tables were fitted on the G1 sample, using weeks before 79 only.
- **Why:** the brief asks for a window not used to choose methods. The G1 policy used the last 16 weeks of the G1 SKUs, and the data has no later weeks. Different SKUs give a held-out set the method choice never saw. The time window overlaps the G1 held-out weeks, but on other SKUs.
- **Alternatives:** an earlier time window (less history before it, and the point policy was chosen on later data); re-fitting G1 (the brief says to keep the point forecast as it is).

## E2. H1: cycle service is the measure the 95% target applies to

- **What:** acceptance uses the share of weeks with no stockout. Fill rate is reported next to it.
- **Why:** a quantile at level p of lead-time demand targets the probability of no stockout in a cycle. Fill rate depends on how large the misses are, and with lumpy retail demand it sits well below cycle service for any of these rules.

## E3. H1: how quantile methods are selected

- **What:** on calibration data, each candidate's stock is compared with the normal rule's at the same service (z by bisection). Candidates more than 3 points from the target are dropped. Intermittent SKUs use the Markov bootstrap, as the brief requires a method that models zero weeks. Elsewhere a method must save more than 5% to replace the simple rule, because differences under that are within the run-to-run noise seen on calibration (normal against itself: 0.1% to 1.4%).
- **Result:** normal for slow, medium and fast; Markov bootstrap for intermittent.
- **Why:** an earlier rule, least stock among candidates within 3 points, rewarded the method that aimed lowest; every method over-covered on calibration weeks. The rule was fixed before the held-out run and not changed after it.
- **Alternatives:** pick per stratum on the held-out results (would contaminate the held-out set).

## E4. H1: the stock criterion is not met in three strata; the test guards the gap

- **What:** `test_reorder_policy_heldout.py` asserts stock within 4% of the oracle-tuned simple rule. It does not assert "no more stock". Measured: slow +3.0%, fast +0.5%, intermittent +3.5%, medium −1.8%.
- **Why:** the brief's stock target is not met on this data. The test documents the measured gap and stops it from growing; it does not claim the target. The same approach was used for G1 bias (overnight 2, D2).

## E5. H1: stock at or above the level orders nothing

- **What:** when stock on hand already reaches the reorder level, no draft is created (`covered_by_stock_on_hand`). Before H1 the formula always ordered at least 1.
- **Why:** an order-up-to policy with stock at the level has nothing to order. A 1-unit draft is noise for a buyer.

## E6. H1: lead-time default and per-pair lead times

- **What:** the codebase has no lead time per supplier-product pair; the supplier's `leadTimeDays` applies to all its products. When the product has no linked supplier, or the supplier document has no lead time, 14 days is used, the horizon used before H1. The draft is flagged and its notes ask a buyer to check.
- **Why:** this keeps the behaviour of products without suppliers unchanged, apart from the flag. A per-pair lead-time model is outside H1.

## E7. H1: history-only fallback, and a year of history for reorders

- **What:** without an ML quantile, the backend uses the normal rule on the SKU's weekly history. With fewer than 4 weeks of history it adds the product's safety stock to the mean instead. Reorders now send 364 days of daily history to the forecast, up from 90.
- **Why:** with one or two weeks of data the spread is not measurable. A normal rule with zero spread decided that 7 units covered three weeks of a 5-a-week product. The quantile methods were evaluated with up to 52 weeks of history; sending 13 would make production differ from what was measured.

## E8. H1: existing tests changed

- `backend/tests/unit/domain-services.test.js`: `computeSuggestedReorderQty` (forecast + safety stock, at least 1) is replaced by `computeOrderUpToQty`. Kept: fractional demand rounds up, and 3 on hand against a level of 15.2 orders 13. Removed: the safety-stock default and the at-least-1 rule, which H1 replaces (E5).
- `backend/tests/integration/reorder-cold-start.test.js` and `workflowA-notifications-socket.test.js`: their ML mocks gain a `leadTimeDemand`, as the real service now sends. The asserted quantities (38, 24) and every other assertion are kept. The comments and one test title now name the quantile instead of "forecast + safety stock".
- `backend/tests/contracts/ml-contract-parity.test.js`: the sample response gains `leadTimeDemand`; the assertion is unchanged.
- `backend/tests/contracts/form-schema-parity.test.js`: `product.serviceLevel: api-only` added to the listed divergences. The override is set through the API; the product form does not edit it.

## E9. H2: lease length, user scope and migration

- **What:**
  - The `IN_PROGRESS` lease is 120 s, four times the server's 30 s request timeout.
  - Keys are unique per `{ orgId, userId, key, method, path }`. The old org-wide unique index is dropped on every API start; a failure is logged, not fatal.
  - Records from before the change (no `userId`) are still honoured within their org until their 24 h TTL. The request-hash formula is unchanged, so retries of pre-deploy requests replay rather than run again.
  - Records with no lease fields hold their key for a lease counted from their creation.
- **Why:** the brief asks for a lease "sized above the longest normal request". The request timeout is the configured upper bound on a request. Keeping the hash and honouring old records is the migration path: a deploy does not turn in-flight retries into double writes.
- **API change:** two users of one org who send the same key now each get their own result instead of a replay or 422. A 409 for a key in progress now carries `Retry-After`. No existing test changed.
- **Alternatives:** store `userId:key` in the old index (see ADR-045); heartbeats (more moving parts for requests that last seconds).

## E10. H3: version required with no compatibility window; status codes

- **What:**
  - Shipment PATCH requires `version`. A missing version is 400 and a mismatch is 409 `CONFLICT`.
  - An edit the status does not allow is 409 `INVALID_STATE`; an illegal tracking transition is 409 `INVALID_TRANSITION`.
  - Delivery from any open status stays allowed.
- **Why:** these are the codes the API already uses for the same situations on requisitions and purchase orders. No first-party client sends a shipment PATCH, so a compatibility window would only keep last-write-wins open.
- **API change:** clients that PATCHed without `version` now get a 400.
- **Existing test changed:** `backend/tests/integration/dlq-and-workflows.test.js` now reads the shipment and sends its version with the PATCH. Its assertions (200, `distanceKm` 2050) are kept.
- **Also:** `backend/stryker.config.mjs` adds `shipmentStateMachine.js` to the mutated files. This widens what the mutation floor covers; it does not loosen it.

## E11. H4: what "schema-invalid" means, codes, and retries

- **What:**
  - An ML answer is checked against a per-caller schema: the contract's types for every field present, and the fields the caller relies on required (forecast: `totalPredictedQty`; delay: `delayedProbability`, `predictedDelayed`; anomaly: `isAnomaly`, `anomalyScore`).
  - Bad answers are `502 ML_SERVICE_ERROR` with `details.reason`, not a new code.
  - Workers treat bad answers as retryable dependency failures.
- **Why:**
  - Requiring every field would break callers that tolerate missing optional fields, and dozens of existing test doubles. The contract tests already enforce full parity with the ML service.
  - A retry may reach a healthy ML instance, or one that has finished deploying; the F8 window bounds the cost.
- **Also:** the `MlPredictionErrors` alert counts `bad_response` too, which widens what pages and does not loosen anything. A promtool unit test was added. ML metrics moved from `observability/metrics.js` to `observability/mlMetrics.js`, with unchanged names, so `metrics.js` stays under the 250-line limit.
- **No existing test changed.**

## E12. H5: replay semantics, sign-up limit and registry lock parameters

- **A12:**
  - A dead-letter record of a job whose work committed is replayed by publishing again, not by re-running the work.
  - While the real-time channel is down the replay is a 503 and the record stays PENDING.
  - A replay that fails after publishing can publish twice; the notification id is the same both times.
- **A14:** the sign-up limit reuses `AUTH_RATE_LIMIT_MAX` over a one-hour window, the same knob as login (15 minutes). No new configuration. CI's k6, e2e and Compose jobs already set this knob or register only a handful of orgs.
- **A16:** lock wait 10 s and stale lock 60 s. A promotion takes milliseconds, and promotions run offline.
- **No existing test changed.** `recordDeadLetter` moved to `queues/deadLetter.js` and is re-exported from `queues/processor.js`, so existing imports keep working. The registry's lock and errors are in `app/registry_lock.py`, to keep files under 250 lines.
