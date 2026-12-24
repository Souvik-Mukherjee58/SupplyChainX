# ADR-047: ML Calls Under One Deadline, with Checked Answers

## Status

Accepted (overnight 3, item H4; audit A15). Amends how the backend calls the ML service. The retry classification of F8 is unchanged and now covers more failures.

## Context

`fetchWithTimeout` cleared its timer when `fetch` resolved, which happens when the response _headers_ arrive. Reading the body had no deadline. An ML instance that sent headers and then stalled held the API request (or worker job) open until the socket's own timeout, about 30 s in the test ([before](../evidence/sde3-9b/H4-before.txt)).

Bodies were read with `response.json()`, so an answer that was not JSON threw a `SyntaxError`. The error handler maps `SyntaxError` to `400 INVALID_JSON`, telling the _client_ its request was malformed. An answer that was valid JSON but broke the contract (for example a string where a number belongs) was used as is: the forecast API answered 200 with it.

## Decision

- **One deadline.** All four ML callers (forecast API, delivery-delay prediction, anomaly worker, reorder worker) go through `postMl` (`backend/src/integrations/mlHttp.js`). One `AbortController` and one `ML_TIMEOUT_MS` timer cover connect, headers and the whole body. When it fires, the request is aborted and the connection closed: the test server sees the client go away. Error statuses are not read; their body is cancelled.
- **Checked answers.** The body is read as text and parsed, then checked with a per-caller schema from `mlContracts.js`. The schema requires the fields the caller cannot work without, and gives every field present the contract's type. Full contract parity with the ML service is still enforced by the contract tests. The result is one of:

  | Outcome        | Meaning                                      |
  | -------------- | -------------------------------------------- |
  | `ok`           | a valid answer                               |
  | `http_error`   | the ML service answered with an error status |
  | `unreachable`  | connection refused, dropped, or timed out    |
  | `bad_response` | `invalid_json` or `schema_mismatch`          |

- **Mapping.**
  - **API callers:** `unreachable` is `503 ML_SERVICE_UNAVAILABLE`, as before. `http_error` and `bad_response` are `502 ML_SERVICE_ERROR`; a bad response carries `details.reason`. The forecast API still serves its last cached forecast first, when it has one. A bad ML answer is never a 4xx.
  - **Anomaly worker:** throws a `DependencyError` with `retryable: true` for `unreachable` and `bad_response`, so F8 retries them with backoff like any outage. An error status is retryable when it is 5xx, 429 or 408.
  - **Reorder worker:** falls back to history for any failure, as before.
- **Metrics.** Every call is observed in `supplychainx_ml_prediction_duration_seconds` with its outcome (`ok`, `http_<status>`, `error`, `bad_response`). Bad responses are also counted in `supplychainx_ml_bad_responses_total{model, reason}`. The ML metrics moved to `observability/mlMetrics.js` (same names). The `MlPredictionErrors` alert now counts `bad_response` as well as `error`, with a promtool test.

## Alternatives considered

- **Keep `fetchWithTimeout` and race `response.json()` against a second timer:** two deadlines that add up, and a body that outlives its timer still holds the socket.
- **Validate with the full response contract:** callers tolerate missing optional fields today (with defaults), and test doubles across the suite send partial answers. Requiring every field would turn a contract-test concern into runtime failures. Only the fields a caller depends on are required.
- **A new error code for bad answers:** `ML_SERVICE_ERROR` (502) already means "the ML service failed"; `details.reason` distinguishes the cases without growing the catalog.

## Consequences

- No ML call outlives `ML_TIMEOUT_MS` (default 5 s), whatever the ML service does after its headers.
- Malformed or contract-breaking answers are 502s, counted by reason, and retried by workers.
- `fetchWithTimeout` remains only for the readiness probe, which reads no body.

## Proof

`backend/tests/integration/ml-client-deadline.test.js`, against a real HTTP server:

- a slow body fails near the deadline and the server sees the request cancelled;
- a dropped connection is a 503;
- truncated JSON, a non-JSON body and a schema mismatch are each a 502 with the reason, counted in the metric;
- each of these is a retryable ML dependency error in the anomaly worker.

`ml-dependency-retry.test.js` (F8) is unchanged and passes.
