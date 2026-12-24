# Overnight 2: decisions

Decisions taken without the owner: what, why, and the alternatives.

## D0. Docker-dependent suites run in CI only

- **What:** the Redis suite, chaos drill, Compose smoke, e2e and k6 are verified by CI on the branch, not locally.
- **Why:** Docker Desktop was not running, and starting it on this machine has filled the C: drive before.
- **Alternatives:** start Docker Desktop (risk to the owner's machine state while unattended).
