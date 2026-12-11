# ADR-004: SHA-256 Verified Model Registry with Compare-and-Swap

## Status

Accepted

## Context

ML artifacts loaded from disk must be tamper-evident, reproducible, and safe against concurrent promotion or bad model regressions.

## Decision

1. Store versioned artifacts under `ml-service/registry/<model_name>/versions/<version>/` alongside `metadata.json` containing the SHA-256 checksum, training seed, dataset attribution, measured metrics, and PSI reference distributions.
2. Maintain `active.json` with a monotonic `cas_seq` and `previous_version`. Promotions and rollbacks require compare-and-swap (`expected_cas_seq`) and atomic file replacement.
3. Verify artifact SHA-256 before loading; refuse FastAPI startup if any required artifact is missing or tampered with.
4. `retrain_and_compare.py` compares candidate metrics against the active model and never promotes an inferior model.

## Consequences

- Deterministic rollback (`rollback`) and strict startup integrity guarantees at the cost of requiring a valid promoted artifact in `registry/` before starting `ml-service`.
