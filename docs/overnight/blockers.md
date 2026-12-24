# Overnight run: blockers

Phases or items that could not be completed, with evidence.

## Pre-existing gate failures (not caused by this run)

| Gate                       | Failure                                                                                                                                                                  | Proof it is pre-existing                                                                                                                                                | Action                                                                                   |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `npm run test:concurrency` | `backend/tests/concurrency/concurrency.b4.test.js` "200 concurrent stock movements" exceeds its 60 s timeout on this machine (65-68 s)                                   | Fails identically with `backend/src` checked out at origin/main `5f2f46d`: [evidence](../evidence/sde3/preexisting-concurrency-b4-origin-main.txt)                      | Left as is: raising the timeout would loosen a test. CI on the branch is the reference.  |
| ML `pytest`                | `ml-service/tests/test_hypothesis_properties.py::test_cost_optimal_threshold_selection_minimizes_expected_cost` exceeds Hypothesis's 200 ms deadline (about 300 ms here) | `ml-service/` has no change against origin/main (`git diff --stat 5f2f46d -- ml-service` is empty): [evidence](../evidence/sde3/preexisting-ml-hypothesis-deadline.txt) | Left as is: raising the deadline would loosen a test. CI on the branch is the reference. |

Both failures are intermittent on this machine: in the Phase 4-5 gate run the concurrency suite (9/9) and the full ML suite (154/154) passed. CI's `backend-tests`, `concurrency-10x` and `ml-tests` jobs passed on this branch (run 51321627584).

## Blockers

None of the phases was blocked. Items that need the owner (an email provider account, deploying, and decisions about data and model retraining) are recorded in [OWNER-TASKS.md](../OWNER-TASKS.md) and the report.
