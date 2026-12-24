# Overnight 2: report

Branch `build/sde3-code-9`, from origin/main `1403a31`, pushed. Nothing was pushed to `main`, no pull request was opened or changed, and nothing was deployed. Decisions taken without the owner are in [decisions.md](decisions.md) (D0 to D8). Blockers and flakes are in [blockers.md](blockers.md), the baseline in [baseline.md](baseline.md), and the independent audit in [audit.md](audit.md).

## Status

| ID  | Item                                              | Status                                                 | Commits                                                                                                                 | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                               | Tests                                                                                                                                                        |
| --- | ------------------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| G1  | Forecast bias                                     | **Partial** (WAPE target met; bias target **not** met) | `9201a41`, `82c555b`, `391db8f`                                                                                         | [summary](../evidence/sde3-code/G1-summary.md), backtest [before](../evidence/sde3-code/G1-before.json) / [after](../evidence/sde3-code/G1-after.json), [candidates tried](../evidence/sde3-code/g1-candidates.md), tests [before](../evidence/sde3-code/G1-tests-before.txt) / [after](../evidence/sde3-code/G1-tests-after.txt), reorder [before](../evidence/sde3-code/G1-reorder-before.txt) / [after](../evidence/sde3-code/G1-reorder-after.txt) | `ml-service/tests/test_forecast_heldout.py`, `ml-service/tests/test_forecast_policy.py`, `backend/tests/integration/reorder-cold-start.test.js` (new cases)  |
| G2  | Socket broadcasts by role                         | **Fixed**                                              | `ffacb48`, `be154c6` (A2)                                                                                               | [before](../evidence/sde3-code/G2-before.txt) / [after](../evidence/sde3-code/G2-after.txt), list [before](../evidence/sde3-code/G2-list-before.txt) / [after](../evidence/sde3-code/G2-list-after.txt)                                                                                                                                                                                                                                                | `backend/tests/integration/socket-role-rooms.test.js`, `backend/tests/unit/user-socket-events.test.js`                                                       |
| G3  | Immediate revocation of access tokens             | **Fixed**                                              | `535aefb`                                                                                                               | [before](../evidence/sde3-code/G3-before.txt) / [after](../evidence/sde3-code/G3-after.txt), [latency](../evidence/sde3-code/G3-latency.txt)                                                                                                                                                                                                                                                                                                           | `backend/tests/integration/token-revocation.test.js`, `backend/tests/perf/auth-token-check.test.js`                                                          |
| G4  | Dispatcher scaling across tenants                 | **Fixed**                                              | `82c9a22`, `7049d5d`, `6e87319`                                                                                         | [summary](../evidence/sde3-code/G4-summary.md), [before](../evidence/sde3-code/G4-before.txt) / [after](../evidence/sde3-code/G4-after.txt)                                                                                                                                                                                                                                                                                                            | `backend/tests/perf/outbox-dispatch-scaling.test.js`, `backend/tests/integration/outbox-explain.test.js`                                                     |
| G5  | Independent audit, high and medium findings fixed | **Fixed** (all 10 high/medium; 6 low recorded)         | `af09831`, `9827050`, `be154c6`, `5945474`, `0cd4ab6`, `0e5ae0f`, `43214db`, `fbcf9be`, `f726e7b`, `3a60787`, `f227b70` | [audit.md](audit.md), with before/after per finding                                                                                                                                                                                                                                                                                                                                                                                                    | `backend/tests/integration/audit/*.test.js`, `frontend/tests/unit/authCacheClear.test.jsx`, new cases in `socket-role-rooms.test.js` and `shipments.test.js` |

## What changed, per item

- **G1:**
  - The backtest has tuning and held-out windows, drops the incomplete final week, adds Croston and SBA, and groups cases by the stratum production assigns at each origin.
  - A per-stratum policy (the lowest held-out WAPE among the model and the baselines) is stored in a new `demand_forecast` registry version, `v20261224073049`. It uses the model for slow, medium and fast SKUs, and an 8-week moving average for intermittent ones.
  - Every forecast response says `method` and `stratum`, and reorder drafts record the method (ADR-040).
  - Held-out WAPE is now no worse than the best baseline in every stratum.
  - **Held-out bias is −21% to −49% in every stratum, so the 10% target is not met.** Every candidate that met it made WAPE worse than the best baseline. The candidates were a calibration fitted on the tuning window, a week-of-year seasonal adjustment, Croston/SBA, and a global level-normalised model (decision D2).
- **G2:**
  - Sockets join org, role and user rooms. Notifications reach only their recipient roles or user, also across replicas.
  - A role change moves open sockets to the new role's room; a deactivation or password reset disconnects them.
  - A user-targeted notification is listed for that user only (ADR-041).
- **G3:**
  - A per-user `tokenVersion` is carried in access tokens. It is bumped on deactivation, password reset, role change and the new `POST /auth/logout-all`.
  - It is checked on every request and socket handshake through a 5-second in-process cache, with pub/sub invalidation.
  - If the version cannot be read, writes fail closed (503) and reads proceed (ADR-042).
  - Measured: a cache hit adds 0.0006 ms at p50; a miss costs 0.75 ms at p50.
- **G4:**
  - Measured first. The tenant-head query already scaled with tenants that have pending events.
  - What grew with all tenants was the busy-aggregate lookup: 4, 202 and 2,002 keys at 10, 1,000 and 10,000 tenants.
  - It is now limited to the round's tenants: 4 keys at every size. Fairness tests pass unchanged (ADR-043).
- **Found by CI in Phase 6, and fixed:**
  - **G4 broke dispatch on production's MongoDB.** The busy-aggregate `distinct` carried a `hint`, which MongoDB accepts only from 7.1. Compose and production run 7.0.14, so the outbox never drained there, and the chaos drill, Compose smoke and k6 failed. Tests passed because mongodb-memory-server defaulted to 8.3.16. The hint is removed, and the in-memory server is now pinned to 7.0.14; the whole backend suite passes on it (D9).
  - **A8 made the dashboard slow.** Its `$lookup` with an inner pipeline ran per balance: 847 ms at the load org's 10,000 balances, and k6's dashboard median reached 1.77 s. The plain `$lookup` takes 82 ms, and a new perf test holds the summary under 400 ms (191 ms after, 1,351 ms before).
- **G5:** see [audit.md](audit.md). The highlights:
  - **A1:** a transfer to the same warehouse written in another letter case no longer loses stock.
  - **A3:** a failure while dead-lettering no longer crashes the worker, and stuck DISPATCHED outbox events are reclaimed.
  - **A4:** org A could download org B's supplier file; it can no longer.
  - **Others:**
    - delete guards (A10);
    - query cache cleared on login and logout (A7);
    - dashboard and analytics aggregated in the database (A8, A9);
    - one delivery counted once (A5);
    - predict-delay permission (A6);
    - socket sync role (A2).

## CI

Final CI run: [51557410294](https://github.com/Souvik-Mukherjee58/SupplyChainX/actions/runs/51557410294) on `3a60787`, the last code commit. All 16 jobs passed:

| Job                                                     | Result  |
| ------------------------------------------------------- | ------- |
| lint-typecheck-audit                                    | success |
| backend-tests (coverage floor 97% with the Redis suite) | success |
| backend-redis-integration                               | success |
| frontend-tests                                          | success |
| ml-tests                                                | success |
| prometheus-rules                                        | success |
| e2e                                                     | success |
| chaos                                                   | success |
| compose-smoke                                           | success |
| k6-smoke                                                | success |
| concurrency-10x                                         | success |
| backend-mutation                                        | success |
| frontend-mutation                                       | success |
| ml-mutation                                             | success |
| backup-restore-drill                                    | success |
| docker-build                                            | success |

Earlier runs on this branch failed on real problems, each fixed in its own commit:

- the 250-line source limit (`82c555b`);
- knip (`535aefb`);
- the duplicate-literal check (`7049d5d`);
- a formatting miss in `audit.md` (`751cc6f`);
- the 97% coverage floor (`f524719`);
- a lint limit in a test (`b8df6b3`);
- the MongoDB 7.0 `distinct` hint (`6e87319`);
- the dashboard `$lookup` latency (`3a60787`).

No job failed once and passed on a re-run without a code change, so no flake is recorded.

Final local gates on `b8df6b3` (Docker-free): lint, typecheck, format, layer, docs, the 250-line check, knip, cycles, purpose and shared all passed. Backend 847/847, concurrency 9/9, frontend 302/302, ML 176/176. On MongoDB 7.0.14 after the pin: backend 855/855, concurrency 9/9.

## Tests changed, and why

Existing tests changed only where behaviour changed on purpose. Every assertion that still applies is kept.

| Test                                                   | Change                                                                                                                       | Why                                                                                               |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `backend/tests/contracts/ml-contract-parity.test.js`   | The sample ML response gained `method` and `stratum`                                                                         | The forecast contract gained two required fields (G1, D3)                                         |
| `backend/tests/integration/ml-v2-workflowC.test.js`    | The delay notification's room assertion is now exactly org A's shipment-alert role rooms                                     | Notifications go to role rooms, not the whole org (G2, D4); the check is stricter than before     |
| `backend/tests/unit/edge-plumbing.test.js`             | Awaits the now asynchronous middleware; stubs the token-state lookup for its synthetic user                                  | Every request checks the token version (G3, D5)                                                   |
| `backend/tests/integration/socket-realtime.test.js`    | Stubs the token-state lookup for the users it never creates                                                                  | The handshake checks the token version (G3, D5)                                                   |
| `backend/tests/contracts/tenant-scope-fitness.test.js` | Removed the entry for the old cross-org busy-aggregate `distinct`; added a reasoned entry for the stuck-outbox recovery scan | G4 removed that query; A3 adds a deliberately cross-org scan whose resets are org-scoped (D6, D7) |
| `backend/tests/contracts/form-schema-parity.test.js`   | Removed the stale `supplier.documents[].storageKey` entry                                                                    | The API no longer accepts that field (A4, D8)                                                     |

Test infrastructure: `backend/package.json` pins mongodb-memory-server to MongoDB 7.0.14, the version Compose and production run (D9). Previously the tests ran 8.3.16.

New tests were added to existing files without changing their tests: `reorder-cold-start.test.js` (G1), `notification-recipients.test.js` (G2), `socket-role-rooms.test.js` (A2) and `shipments.test.js` (A5). No threshold, coverage floor, mutation floor, chaos limit or k6 budget was changed. No lint, type or coverage suppression was added.

## Decisions taken without the owner

- **D0:** Docker-dependent suites (Redis, chaos, Compose smoke, e2e, k6) are verified in CI only; Docker was not started locally.
- **D1:** the G1 policy is selected on held-out WAPE, as the brief specified. This conflicts with "tune only on the tuning window"; the selection bias is disclosed.
- **D2:** no bias calibration that costs WAPE. The bias target is left unmet, with evidence.
- **D3:** the contract additions are `method` and `stratum`, with a plain-string `stratum`.
- **D4:** notification routing (recipient user, else roles, else the org for older payloads), with role changes and revocation carried over the existing Redis channel.
- **D5:** G3 fails closed for writes only; the cache is in-process with pub/sub invalidation.
- **D6:** G4 changed what the measurement showed was growing, not the premise in the brief.
- **D7:** A3 recovers stuck outbox events by checking BullMQ job state, not a lease.
- **D8:** A4 strips client-supplied storage keys and PATCH documents instead of refusing them, to keep the web client working.
- **D9:** tests now run production's MongoDB (7.0.14), after a 7.1-only query option broke dispatch in Compose.

## Left open

- **G1, forecast bias:** the served forecast under-forecasts the held-out window by 21% to 49% in every stratum. Meeting |bias| ≤ 10% without worse WAPE needs something this run did not find. A model trained across strata with a mean-unbiased objective plus yearly seasonality came closest (medium +3%, fast +6%), but with WAPE 0.04 behind the moving average. An owner should decide whether bias or WAPE matters more for reorders.
- **G1, selection bias:** the per-stratum policy was chosen on the held-out window, as the brief specified, so its held-out numbers are slightly optimistic.
- **Audit low findings A11 to A16:** recorded, not fixed. They are idempotency keys after a crash, dead-lettering a completed event, shipment PATCH lost updates, double IP rate limiting, ML response-body timeout, and registry CAS atomicity.
- **A6:** per-shipment deduplication of delay predictions was not added; only the permission was fixed.
- **Not run locally:** the Redis suite, chaos drill, Compose smoke, e2e and k6, because Docker was not running. CI runs them.
- **Upgrade MongoDB, or keep the pin:** if the owner upgrades Compose and production past 7.0, the pin in `backend/package.json` should move with it.
- **Measurements on one laptop:** the G3 latency and G4 scaling numbers come from one laptop against the in-memory MongoDB test server.
