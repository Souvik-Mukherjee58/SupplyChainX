# Owner Actions (Not Done By The Coding Agent)

These GitHub / hosting settings cannot be changed from this repository's source tree. The coding agent does not create PRs, force-push, or change repo settings.

## Required once `main` exists

1. Set **`main` as the default branch** (GitHub: Settings → General → Default branch).
2. Close [PR #1](https://github.com/Souvik-Mukherjee58/SupplyChainX/pull/1) and [PR #2](https://github.com/Souvik-Mukherjee58/SupplyChainX/pull/2) as **superseded by `main`** (linear history already contains `build/sde1-sde2` → `build/phase2` → `src/sde3-10`).
3. Optionally protect `main`:
   - Disallow force pushes
   - Require linear history (no merge commits)
   - Require the `CI` workflow jobs to pass before merge (if PRs are used later)
4. After `main` is the default and CI is green, delete the old `build/*` and `src/*` remote branches.

## Not in scope (do not do from CI or this tree)

- Cloud deploys, paid accounts, secrets rotation, or production DNS
- GitHub secret values beyond what `.env.example` documents
- Retraining or replacing ML model artifacts
