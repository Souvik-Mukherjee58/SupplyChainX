# Overnight 3: baseline on origin/main (`20d83aa`)

Run on 2026-12-24 on `build/sde3-code-9b` before any change, from `A:\SupplyChainX` ([log](../evidence/sde3-9b/baseline-gates.txt)). Backend tests use MongoDB 7.0.14, pinned in `backend/package.json`.

| Gate                                                                                                           | Result    |
| -------------------------------------------------------------------------------------------------------------- | --------- |
| lint, typecheck, format:check, layer-check, circular-check, docs:check, knip, purpose:check, shared:check, dup | pass      |
| ML `ruff check app scripts`, `mypy app`                                                                        | pass      |
| Backend unit + integration (`npx vitest run`, MongoDB 7.0.14 replica set in memory)                            | 855 / 855 |
| Backend concurrency (`npm run test:concurrency`)                                                               | 9 / 9     |
| Frontend (`npx vitest run`)                                                                                    | 302 / 302 |
| ML (`pytest tests`)                                                                                            | 176 / 176 |

**Docker:** Docker Desktop is running on this machine for this run (C: has 11 GB free). The chaos drill, Compose smoke, k6, e2e and backup drill are still left to CI, and the suites that need Redis are run locally only with a throwaway Redis container. The heavy suites start the whole Compose stack, which has crashed WSL and filled C: on this machine before (decision E0).

No gate failed on origin/main, so nothing was recorded as pre-existing.
