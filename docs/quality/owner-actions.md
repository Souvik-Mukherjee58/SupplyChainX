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

## Decisions needed (behaviour or contract changes the agent did not make)

1. **Movement form zero-cost defect.** An empty "Unit Cost (Paise, optional)" input is sent as `unitCostPaise: 0`, so receipts and adjustments entered without a cost are valued at zero. Fix: send no `unitCostPaise` when the input is empty. See [ADR-021](../adr/021-frontend-form-schema-parity.md).
2. **Form rules looser than the API.** Login password has no 128-character maximum, and movement quantity allows `<= 0`. The API rejects both inline, so the fix is UI-only. See [ADR-021](../adr/021-frontend-form-schema-parity.md).
3. **ML enum narrowing.** Choose whether to declare `riskLevel` and `severity` as `Literal[...]` in the Pydantic models (a published schema change; output unchanged). See [ADR-020](../adr/020-ml-contract-parity.md).
4. **`SkuId` branding.** Relax the brand to the product schema's SKU rule, tighten the product schema, or leave SKUs unbranded. See [ADR-017](../adr/017-strict-types-and-branded-ids.md).

## Not in scope (do not do from CI or this tree)

- Cloud deploys, paid accounts, secrets rotation, or production DNS
- GitHub secret values beyond what `.env.example` documents
- Retraining or replacing ML model artifacts
