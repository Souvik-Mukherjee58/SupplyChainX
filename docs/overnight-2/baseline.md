# Overnight 2: baseline on origin/main (`1403a31`)

Run on 2026-12-24, before any change on `build/sde3-code-9`, from `A:\SupplyChainX` ([log](../evidence/sde3-code/baseline-gates.txt)).

| Gate                                                                                                      | Result    |
| --------------------------------------------------------------------------------------------------------- | --------- |
| lint, typecheck, format:check, layer-check, circular-check, docs:check, knip, purpose:check, shared:check | pass      |
| ML `ruff check app scripts`, `mypy app`                                                                   | pass      |
| Backend unit + integration (`npx vitest run`, MongoDB replica set in memory)                              | 813 / 813 |
| Backend concurrency (`npm run test:concurrency`)                                                          | 9 / 9     |
| Frontend (`npx vitest run`)                                                                               | 300 / 300 |
| ML (`pytest tests`)                                                                                       | 154 / 154 |

**Not run locally:** Docker Desktop is not running on this machine. The Redis suite (`npm run test:redis`), the chaos drill, Compose smoke, k6 and e2e rely on CI for this run. Starting Docker was not attempted; on this machine Docker has filled the C: drive before (see [OWNER-TASKS.md](../OWNER-TASKS.md)). Without `REDIS_URL` the backend suite skips the Redis tests by design (`backend/vitest.config.js`).

No gate failed on origin/main, so nothing was recorded as pre-existing.
