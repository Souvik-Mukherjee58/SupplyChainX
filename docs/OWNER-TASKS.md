# Owner tasks

Things the coding agent must not do: accounts, secrets, deploys, paid services, repository settings, and decisions about the owner's own machine. Each item names where it comes from. Older items stay in [owner-actions.md](quality/owner-actions.md).

## Repository settings

1. Protect `main`: disallow force pushes, require linear history, and require the CI workflow to pass.
2. Turn on GitHub secret scanning and push protection, plus Dependabot alerts. They are not code, so they are listed as open in [security.md](security.md).
3. Set `main` as the default branch, close the superseded PRs, and delete the old `build/*` and `src/*` branches ([owner-actions.md](quality/owner-actions.md)).

4. Decide whether the strict k6 latency gate should run on a larger or self-hosted runner. On shared `ubuntu-latest` runners it fails about one run in three, from runner speed alone ([blockers.md](quality/blockers.md)).

## Secrets (values never enter the repository)

| Name                                      | Used by         | Notes                                                           |
| ----------------------------------------- | --------------- | --------------------------------------------------------------- |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | API, worker     | 32+ random characters each                                      |
| `ML_INTERNAL_TOKEN`                       | API, worker, ML | Shared between the API and the ML service only                  |
| `METRICS_TOKEN`                           | API, ML         | 16+ characters; the API will not start in production without it |
| `MONGO_URI`                               | API, worker     | Replica set (transactions)                                      |
| `REDIS_URL`                               | API, worker     |                                                                 |
| `CORS_ORIGIN`                             | API             | Exact origin of the web app                                     |

## Local machine (Windows)

1. `C:` keeps filling up. When Docker runs heavy containers, WSL crashes and writes crash dumps to `%LOCALAPPDATA%\Temp\wsl-crashes` (11.5 GB at last count), which fills the disk, which crashes WSL again. Deleting that folder, or moving Docker's disk image to `A:` (Docker Desktop, Settings, Resources, Disk image location), breaks the loop. Until then the Docker-dependent gates are measured in CI ([blockers.md](quality/blockers.md)).
2. Run Node test gates from `A:\SupplyChainX` (upper-case drive letter). From `a:\`, Vitest loads twice and every suite fails.

## Fresh-session audit (Phase 6)

The independent audit must run in a new session the owner starts, not one spawned by this session. The brief for it is in the programme description (Phase 6).
