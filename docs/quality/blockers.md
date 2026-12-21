# Blockers and known-flaky gates

Gates that could not be met honestly, or that fail for reasons unrelated to the change under test. Each entry names its evidence. Thresholds are not lowered to make an entry go away.

## Strict k6 smoke p95 on shared GitHub runners (open)

`loadtests/smoke.js` enforces `http_req_duration{phase:steady}` p95 < 235 ms on pushes to main (`K6_SMOKE_MODE=strict`, ADR-016). The baseline run passed at 225.65 ms ([k6-smoke.txt](../evidence/baseline/ci-49314881784/k6-smoke.txt)), a margin of about 4%.

It has since failed on commits that changed no runtime code:

| Commit    | Change                                             | Steady p95 | Outcome                                                                  |
| --------- | -------------------------------------------------- | ---------- | ------------------------------------------------------------------------ |
| `8054890` | ML feature rounding (backend feature helpers only) | 275.64 ms  | Failed. Passed on rerun of the same commit (run 50045160442, attempt 2). |
| `f74580a` | Tests, docs and CI configuration only              | 334.21 ms  | Failed. Passed on rerun of the same commit (run 50068285291, attempt 2). |
| `cf0397e` | startServer refactor, tests, CI config             | 241.36 ms  | Failed (run 50070723791, attempt 1). Rerun requested.                    |
| `f05a24b` | Tests and docs only                                | 310.46ms   | Failed (run 50072334695). The next commit, `f8434bb`, passed.            |
| `6691a39` | Deploy config, env schema, docs                    | 317.63 ms  | Failed (run 50131305637). Every other job in the run passed.             |

In both failures the slowdown is spread across CPU-bound endpoints the commits did not touch (login, dashboard, forecast), which points at runner contention rather than a regression. A gate that fails on unchanged code cannot tell a regression from noise. The fix belongs in Phase 4: keep the p95 budget, but measure it where it is stable, and record the runner's CPU so a run can be judged. Until then, a strict-k6 failure on a commit is rerun once before it is treated as real, and both attempts are recorded here.

## Local Docker on the owner's machine (environmental)

During Phase 2 the C: drive filled up twice. Each time WSL crashed under Docker load and wrote gigabytes of crash dumps to `%LOCALAPPDATA%\Temp\wsl-crashes`, which filled the disk again. Docker-dependent gates (mutmut in a container, the compose stack, k6, chaos tests) were therefore measured in CI. The ML mutation score with the new tests was first measured there: 968/1022 killed, 94.72% (run 50068285291, job `ml-mutation`). Local runs resume when C: has room. The owner decides whether to delete the crash dumps.
