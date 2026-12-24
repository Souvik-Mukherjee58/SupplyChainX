# Overnight 2: decisions

Decisions taken without the owner: what, why, and the alternatives.

## D0. Docker-dependent suites run in CI only

- **What:** the Redis suite, chaos drill, Compose smoke, e2e and k6 are verified by CI on the branch, not locally.
- **Why:** Docker Desktop was not running, and starting it on this machine has filled the C: drive before.
- **Alternatives:** start Docker Desktop (risk to the owner's machine state while unattended).

## D1. G1: how the per-stratum forecast policy is chosen

- **What:** for each stratum the policy is the method with the lowest held-out WAPE among the production model and the baselines (seasonal naive, 8-week moving average, Croston, SBA), as the brief specifies ("use the model only where it beats the best baseline on held-out WAPE"). It is stored in a new registry version of `demand_forecast`, with the tuning and held-out metrics it was chosen from. Strata are decided at inference from thresholds learned on data before the tuning window.
- **Why:** the brief defines the policy that way. It conflicts with "tune only on the tuning window"; the selection among five fixed methods is the only use of the held-out window, and the report says so. A tuning-window selection would keep the model in all four strata. It would then lose to the moving average on held-out WAPE for intermittent SKUs: 0.805 vs 0.739. Cases are grouped by the stratum production assigns at each origin, the way the policy is applied; an earlier draft grouped them by the sampled stratum, and the two disagreed.
- **Alternatives:** select on the tuning window (no selection bias, but fails the WAPE acceptance for intermittent SKUs); a third validation window (too little history: 105 complete weeks, 26 needed before the first origin).

## D2. G1: no bias calibration that costs WAPE

- **What:** the cause of the model's own bias was measured: about −8% to −17% on regular SKUs and −45% on intermittent ones in the tuning window, before any seasonality. The log target (`log1p`, inverted with `expm1`) predicts a geometric mean, and level scaling shrinks predictions toward the training panel's mean. A multiplicative calibration fitted on the tuning window removes that bias, but it raises tuning WAPE in every stratum (slow 0.969 to 1.042, medium 0.804 to 0.862, fast 0.568 to 0.587, intermittent 1.187 to 1.425). So it is reported and not adopted, per the brief ("do not reach the bias target by inflating forecasts at the cost of WAPE").
- **Why:** WAPE is minimised by a median-like forecast, zero bias by the mean. For skewed weekly demand they differ, so on this data no candidate tried reaches |bias| ≤ 10% with WAPE no worse than the best baseline. The candidates were calibration, a week-of-year seasonal adjustment, Croston/SBA, and a global, level-normalised, direct multi-horizon XGBoost model (squared error and Tweedie) trained on all strata. Results: [g1-candidates.md](../evidence/sde3-code/g1-candidates.md).
- **Alternatives:** adopt calibration (meets bias in medium and intermittent, but WAPE worse); ship the global model (WAPE worse than the moving average for medium and fast).

## D3. G1: one existing test changed

- **What:** `backend/tests/contracts/ml-contract-parity.test.js`, "accepts a payload shaped like a real ML forecast response". Its sample payload gained the two new required response fields, `method` and `stratum`. The assertion (the backend schema parses the sample unchanged) is kept.
- **Why:** the forecast response contract gained two fields on purpose (G1), and a real response always carries them.
- **Also:** `stratum` is a plain string (`unclassified` when there is no policy), not a nullable one. The parity tool cannot compare nullable unions, and a sentinel keeps the contract simple.

## D4. G2: routing and one existing test changed

- **What:** a notification goes to its recipient user's room if it has one, otherwise to its recipient roles' rooms. Only a payload with neither, an older shape, still goes to the whole org, which keeps the existing relay test (`socket-realtime.test.js`) valid unchanged. Role changes and session revocation reach open sockets on every replica through the existing Redis channel, not the Socket.IO Redis adapter (ADR-041).
- **Changed test:** `backend/tests/integration/ml-v2-workflowC.test.js` asserted that a high-risk delay notification went to `org:<orgA>`. It now asserts it went to exactly org A's rooms for `SHIPMENT_ALERT_ROLES`. The parts that still apply (org A only, the `notification:created` event, at least one event) are kept, and the room check is stricter than before.
- **Alternatives:** the Socket.IO Redis adapter (a new dependency); filtering on the client (the payload would still reach other users).

## D5. G3: what fails closed, and two tests' setup

- **What:** if the token version cannot be read, writes fail closed (503) and reads and socket handshakes proceed on the token's signed claims, counted in a metric. The cache is in-process (5-second TTL) with pub/sub invalidation rather than Redis (ADR-042). Role changes bump the version too, so a downgrade is enforced on the next request and the client's existing refresh-on-401 picks up the new role.
- **Changed tests (setup only):**
  - `backend/tests/unit/edge-plumbing.test.js`, "accepts a valid token and hands off to the per-user rate limiter", now awaits the (now asynchronous) middleware.
  - `backend/tests/integration/socket-realtime.test.js` signs tokens for users it never creates.
  - Both now stub `authRepository.findTokenState` to report an active user at version 0. Every assertion is unchanged; refusing tokens of users who do not exist is the intended new behaviour.
- **Alternatives:** create real users in those tests (larger change to tests about other behaviour); fail closed for reads too.

## D6. G4: what was changed, after measuring

- **What:** the measurement showed the tenant-head query was already proportional to tenants with pending events. The part that grew with all tenants was the global busy-aggregate lookup. It is now limited to the round's tenants (ADR-043). The tenant-scope fitness allowlist entry for the old cross-org `distinct` is removed: the query it exempted no longer exists, so the allowlist is stricter.
- **Why:** the brief asked to measure first. The premise ("queries every tenant head each round") did not match the plan output, so the change targets what the numbers showed.
- **Alternatives:** a maintained "tenants with pending events" set (more moving parts for no measured gain).

## D7. G5/A3: recovering stuck outbox events

- **What:** the worker's `failed` listener never rejects; a failure while dead-lettering is logged. Every 30th outbox poll (about once a minute), events DISPATCHED for more than 10 minutes whose BullMQ job will not run again (missing, failed or completed) go back to PENDING; a finished job with the same id is removed first so the event can be re-added. A redelivery deduplicated by the ledger now completes its outbox row, so a reclaimed event whose work had committed is not processed twice and is not left blocked. One tenant-scope allowlist entry was added for the cross-org scan of stuck events; the reset itself is org-scoped.
- **Why:** an unhandled rejection ends a Node 22 process, and a stuck DISPATCHED event blocks every later event of its aggregate forever.
- **Alternatives:** a lease (`lockedUntil`) on DISPATCHED events (needs the worker to renew it during long retries; F8 retries can last half an hour); a global `unhandledRejection` handler (hides the cause instead of fixing the call site).

## D8. G5/A4: supplier documents

- **What:** the API no longer accepts `storageKey` in supplier documents (only the upload endpoint sets it), and supplier PATCH no longer accepts `documents`; both are dropped silently, since the schemas strip unknown keys and the web client keeps working. A download reads only from `<uploadDir>/<orgId>/`, and a key outside the caller's folder is 404. The form/API parity list loses its now-stale `supplier.documents[].storageKey` entry. OpenAPI regenerated.
- **Why:** before, org A could point a document at org B's file and download it (proved by the test). A PATCH with `documents` also orphaned uploaded files.
- **Contract:** narrowing what the API accepts is a change. Clients sending those fields see them ignored rather than refused, so nothing breaks.
- **Alternatives:** refuse the fields with 400 (breaks the web client's edit payload); keep the field and validate its prefix (still lets a client choose a key).

## D9. Tests run the production MongoDB version

- **What:** CI's Compose-based jobs (chaos, Compose smoke, k6) failed after G4: the relay's busy-aggregate `distinct` carried a `hint`, which MongoDB accepts only from 7.1. Compose and production run `mongo:7.0.14`, so every dispatch round failed there and the outbox never drained. The tests passed because mongodb-memory-server defaulted to MongoDB 8.3.16. The hint is removed (the index still serves the query; the G4 scaling test shows 4 keys at every size on 7.0.14). `backend/package.json` now pins mongodb-memory-server to 7.0.14, so unit, integration, concurrency and e2e tests run the version production runs.
- **Proof:** on 7.0.14, before the fix the fairness and explain tests fail with `BSON field 'distinct.hint' is an unknown field` ([before](../evidence/sde3-code/mongo70-before.txt)); after it they pass ([after](../evidence/sde3-code/mongo70-after.txt)). The whole backend suite (855 tests) and the concurrency suite (9) pass on 7.0.14.
- **Alternatives:** keep testing on 8.3 and upgrade Compose to 8.x (an infrastructure change for the owner; recorded in the report).
