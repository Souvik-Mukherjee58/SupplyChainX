# Overnight 4: baseline on origin/main (`5315dc6`)

Run on 2026-12-24 on `build/sde3-code-95`, branched from origin/main (which contains `ffdb3d2`), before any change, from `A:\SupplyChainX` ([log](../evidence/sde3-95/baseline-gates.txt)). Backend tests use MongoDB 7.0.14.

| Gate                                                                                                           | Result    |
| -------------------------------------------------------------------------------------------------------------- | --------- |
| lint, typecheck, format:check, layer-check, circular-check, docs:check, knip, purpose:check, shared:check, dup | pass      |
| ML `ruff check app scripts`, `mypy app`                                                                        | pass      |
| Backend unit + integration                                                                                     | 978 / 978 |
| Backend concurrency                                                                                            | 9 / 9     |
| Frontend                                                                                                       | 302 / 302 |
| ML (`pytest tests`)                                                                                            | 205 / 205 |

**Docker** is available on this machine. As in overnight 3 (decision E0), the Compose-based suites run in CI only: chaos, Compose smoke, k6, e2e and the backup drill. Local runs that need Redis use a throwaway `redis:7.4.7-alpine` container on a spare port.

No gate failed on the baseline.
