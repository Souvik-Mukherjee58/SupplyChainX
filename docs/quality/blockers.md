# Blockers and known-flaky gates

Gates that could not be met honestly, or that fail for reasons unrelated to the change under test. Each entry names its evidence. Thresholds are not lowered to make an entry go away.

## Strict k6 smoke p95 on shared GitHub runners (open)

`loadtests/smoke.js` enforces `http_req_duration{phase:steady}` p95 < 235 ms on pushes to main (`K6_SMOKE_MODE=strict`, ADR-016). The baseline run passed at 225.65 ms ([k6-smoke.txt](../evidence/baseline/ci-49314881784/k6-smoke.txt)), a margin of about 4%.

It has since failed on commits that changed no runtime code:

| Commit    | Change                                             | Steady p95 | Outcome                                                                                                                                   |
| --------- | -------------------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `8054890` | ML feature rounding (backend feature helpers only) | 275.64 ms  | Failed. Passed on rerun of the same commit (run 50045160442, attempt 2).                                                                  |
| `f74580a` | Tests, docs and CI configuration only              | 334.21 ms  | Failed. Passed on rerun of the same commit (run 50068285291, attempt 2).                                                                  |
| `cf0397e` | startServer refactor, tests, CI config             | 241.36 ms  | Failed (run 50070723791, attempt 1). Rerun requested.                                                                                     |
| `f05a24b` | Tests and docs only                                | 310.46ms   | Failed (run 50072334695). The next commit, `f8434bb`, passed.                                                                             |
| `6691a39` | Deploy config, env schema, docs                    | 317.63 ms  | Failed (run 50131305637). Every other job in the run passed.                                                                              |
| `09ccb28` | Tests and docs only                                | 322.52 ms  | Failed (run 50768121385) on an `AMD EPYC 7763`. The fully green run 50765206460 one commit earlier ran on an `AMD EPYC 9V74` (205.94 ms). |

Measured cause ([k6-runner-variance.txt](../evidence/phase4/k6-runner-variance.txt)): between a failing run (50131305637) and the next passing one (50128915656), every endpoint's p95 is about twice as slow, including login, which is pure CPU (password hashing), and the run completed 2,570 instead of 4,224 requests at the same 5 VUs. A regression would slow particular endpoints, not all of them uniformly; this is the runner's speed. The k6 job now prints the runner's CPU model, so each failure can be matched to the hardware it ran on.

What would fix it, without loosening the 235 ms budget: run the strict gate on a dedicated or larger runner (an owner decision about paid runners, in [OWNER-TASKS.md](../OWNER-TASKS.md)), or compare each run against a baseline measured on the same runner in the same job. Until then a strict-k6 failure is rerun once before it is treated as real, and every failure is listed above. This gate is **open**: main is not reliably green on it.

## Local Docker on the owner's machine (environmental)

During Phase 2 the C: drive filled up twice. Each time WSL crashed under Docker load and wrote gigabytes of crash dumps to `%LOCALAPPDATA%\Temp\wsl-crashes`, which filled the disk again. Docker-dependent gates (mutmut in a container, the compose stack, k6, chaos tests) were therefore measured in CI. The ML mutation score with the new tests was first measured there: 968/1022 killed, 94.72% (run 50068285291, job `ml-mutation`). Local runs resume when C: has room. The owner decides whether to delete the crash dumps.
