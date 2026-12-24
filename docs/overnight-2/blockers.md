# Overnight 2: blockers and flakes

Each entry gives the evidence. Nothing failed at the baseline ([baseline.md](baseline.md)).

## During the run

- **Blocked:** nothing. G1 is Partial on its merits (the bias target is not met), not blocked; see the report.
- **Flakes:** none. Every CI failure on the branch was a real problem with a fix commit (listed in the report).
- **Not run locally:** the Docker-based suites (Redis, chaos, Compose smoke, e2e, k6), because Docker was not running (D0). CI ran them; all passed on `3a60787`.
