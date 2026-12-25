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

| `backend/src/domain/reorderPolicy.js:56` | `p < P_LOW` to `p <= P_LOW` | H1. At p = 0.02425 the central and tail formulas of the inverse normal agree to about 1e-9: the two branches are the same function there. |
| `backend/src/domain/reorderPolicy.js:57` | `p > 1 - P_LOW` to `p >= 1 - P_LOW` | Same boundary on the upper tail. |

The guards stay because `backend/tests/unit/domain-services.test.js` pins the public contract that negative quantities return 0 instead of throwing. Removing the zero half of each guard would only move the equivalence to the `<` form.

## Frontend (Stryker), [frontend-stryker.txt](../evidence/phase2/frontend-stryker.txt)

Score 96.23%: 761 killed, 4 timed out, 25 survived or uncovered, 12 runtime errors (not scored). Unlike the backend, not every frontend survivor is equivalent: 21 could be killed and have not been yet. They are listed so the gap is visible.

Equivalent:

| Location                         | Mutant                                                                            | Why it is equivalent                                                    |
| -------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `frontend/src/api/client.js:157` | `body !== undefined ? JSON.stringify(body) : undefined` to `JSON.stringify(body)` | `JSON.stringify(undefined)` is already `undefined`.                     |
| `frontend/src/api/client.js:163` | `serialized !== undefined ? { body } : {}` to `{ body: serialized }`              | A `body: undefined` fetch option is the same as no body.                |
| `frontend/src/api/http.js:27`    | `externalSignal?.reason` to `externalSignal.reason`                               | The handler is only attached when `externalSignal` exists.              |
| `frontend/src/api/http.js:57`    | `catch(() => null)` to `catch(() => undefined)`                                   | Every caller reads the result through `?.`, which treats both the same. |

Killable, not yet killed:

| Location                                              | What is missing                                                                                                                                                                                          |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frontend/src/api/client.js:10`                       | Fallback API base: a static module constant, never re-evaluated per mutant.                                                                                                                              |
| `frontend/src/api/client.js:53`, `:191`, `:204`       | Should already be killed by `api-edges.test.js` (non-JSON refresh body; `skipAuthRetry` on upload and raw). Unexplained; investigate the per-test coverage attribution.                                  |
| `frontend/src/api/client.js:90` (x2)                  | `startsWith` vs `endsWith` on the credential paths: needs a 401 on `/auth/login?…`.                                                                                                                      |
| `frontend/src/api/client.js:124`                      | Signal forwarding on the retry after a refresh.                                                                                                                                                          |
| `frontend/src/api/auth.js:45`                         | `skipAuthRetry` on accept-invite: needs a 401 there with a refresh counter.                                                                                                                              |
| `frontend/src/hooks/useNotificationFeed.js:14-20` (5) | Socket base URL for a relative or invalid `VITE_API_URL`: needs the module re-imported with a different env.                                                                                             |
| `frontend/src/hooks/useNotificationFeed.js:73` (1)    | `roleChanged.current?.()` to `roleChanged.current()`: the role handler is registered only while a callback is passed (`listensForRole`), so `current` is never undefined when it runs (overnight-5 G11). |
| `frontend/src/hooks/useProcurementController.js` (13) | Permission names, default form values and reset callbacks in the page controller.                                                                                                                        |

## Incremental mode

`backend/stryker.config.mjs` and `frontend/stryker.config.mjs` previously ran with `incremental: true`, and CI restored the incremental file from cache with a fallback key. On the same tree, an incremental run reported 96.13% with 14 survivors and 5 mutants without coverage. A forced full run reported 98.37% with 8 survivors. The difference came from static (module-level) mutants, such as Zod schema definitions and module constants, whose earlier results were reused after their tests changed. A gate that can reuse stale results in either direction is not a gate, so both configs now run in full and CI no longer caches the file.
