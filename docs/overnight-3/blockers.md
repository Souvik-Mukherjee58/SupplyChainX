# Overnight 3: blockers

Nothing is blocked.

## Observations (not blockers)

- **Local only:** `tests/concurrency/concurrency.b4.test.js` ("200 concurrent stock movements") times out at its 60 s limit on this laptop when the coverage run includes the Redis suite (`REDIS_URL` set, throwaway Redis container). It fails the same way on origin/main's source (`20d83aa`), so the H changes did not cause it. It passes in CI (run 51600035903, `backend-tests`). The limit was not touched. Coverage with Redis and this one test excluded: 97.54% lines (floor 97%).
