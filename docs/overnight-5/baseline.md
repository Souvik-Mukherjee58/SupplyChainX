# Overnight 5: baseline on origin/main (`e652b86`)

`build/sde2-closeout` was branched from origin/main (`e652b86`, which contains `5d113cb`) before any change. Gates run from `A:\SupplyChainX` on MongoDB 7.0.14 ([static gates](../evidence/sde2-closeout/baseline-gates.txt), [tests](../evidence/sde2-closeout/baseline-tests.txt)).

| Gate                                                                                                           | Result                                 |
| -------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| lint, format:check, typecheck, docs:check, shared:check, knip, dup, purpose:check, layer-check, circular-check | pass                                   |
| ML `ruff check app scripts`, `mypy app`                                                                        | pass                                   |
| Backend unit + integration (with coverage)                                                                     | 1067 / 1067, lines 96.75% (floors met) |
| Backend concurrency                                                                                            | 9 / 9                                  |
| Frontend                                                                                                       | 337 / 337                              |
| ML `pytest tests --cov-fail-under=97`                                                                          | 229 / 229, coverage 98.62%             |

As in overnights 3 and 4, the Compose-based suites (chaos, Compose smoke, k6, e2e in CI mode, backup drill) and the Redis suite run in CI; Docker is not running on this machine. The last CI run on this code, 51740193054 on `e74e8ab`, passed every job.

No gate failed on the baseline.
