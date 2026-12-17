# Surviving mutants

Every mutant left alive by a full mutation run (incremental mode is off, see below), with the reason it cannot be killed. A survivor that a test could kill does not belong here: it gets a test.

## Backend (Stryker), [backend-stryker.txt](../evidence/phase2/backend-stryker.txt)

Score 99.17%: 480 killed, 4 survived, 0 without coverage.

| Location                        | Mutant                                | Why it is equivalent                                                                                                          |
| ------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `backend/src/utils/money.js:38` | `quantity <= 0` to `quantity < 0`     | At `quantity = 0` the guard is skipped and `Money.averagePer(Quantity 0)` returns 0 anyway, the same value the guard returns. |
| `backend/src/utils/money.js:52` | `qtyToIssue <= 0` to `qtyToIssue < 0` | At `qtyToIssue = 0`, `Money.proportional` multiplies by 0 and returns 0.                                                      |
| `backend/src/utils/money.js:52` | `currentQty <= 0` to `false`          | `Money.proportional` already returns 0 when the total quantity is 0.                                                          |
| `backend/src/utils/money.js:52` | `currentQty <= 0` to `currentQty < 0` | Same as above: a total of 0 yields 0 with or without the guard.                                                               |

The guards stay because `backend/tests/unit/domain-services.test.js` pins the public contract that negative quantities return 0 instead of throwing. Removing the zero half of each guard would only move the equivalence to the `<` form.

## Incremental mode

`backend/stryker.config.mjs` and `frontend/stryker.config.mjs` previously ran with `incremental: true`, and CI restored the incremental file from cache with a fallback key. On the same tree, an incremental run reported 96.13% with 14 survivors and 5 mutants without coverage. A forced full run reported 98.37% with 8 survivors. The difference came from static (module-level) mutants, such as Zod schema definitions and module constants, whose earlier results were reused after their tests changed. A gate that can reuse stale results in either direction is not a gate, so both configs now run in full and CI no longer caches the file.
