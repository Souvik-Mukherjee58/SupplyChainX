# ADR-025: Atomic Multi-Collection Writes and Immutable ML Module State

## Status

Accepted

## Context

- Every backend write that touches more than one collection (balance + ledger + audit + outbox, entity + audit) must commit or roll back as a unit. The code used `backend/src/utils/transactions.js::withTransaction`, but no test forced a failure halfway through a write.
- The ML service held module-level mutable lists of feature columns and a mutable set of required columns. It also needed to show that a tampered artifact is never deserialised.

## Decision

1. Audit of backend write paths: every module that writes through a repository either opens `withTransaction` or receives the caller's `session`. The one exception, the forecast prediction log, writes a single collection.
2. `backend/tests/integration/transaction-rollback.test.js::"receipt: balance, stock movement and outbox rows are all rolled back"` and its siblings fail the audit write (the last step in each transaction). They assert that the receipt's balance, movement and outbox rows, a transfer's source and destination balances, and a product create are all rolled back, and that a retry succeeds afterwards.
3. ML feature constants are immutable:
   - delay/anomaly columns are `Final` tuples;
   - `REQUIRED_COLUMNS` is a `frozenset`;
   - `FEATURE_COLUMNS` is a `pd.Index` (immutable, and still a valid DataFrame column indexer for existing callers);
   - training scripts wrap DataFrame indexing in `list()`, so persisted `feature_columns` stay plain lists.
4. Settings stay typed through `ml-service/app/config.py::Settings` (pydantic-settings), created by `ml-service/app/config.py::get_settings` and injected into `create_app`.
5. Model loading stays in one class, `ml-service/app/registry.py::ModelRegistry`. Its `load_active` verifies SHA-256 before `pickle.load`. `ml-service/tests/test_registry_integrity_paths.py::"test_tampered_artifact_is_never_unpickled"` replaces `pickle.load` with a function that fails the test if called, then loads a tampered artifact.

## Consequences

No model artifact or training data was modified, and nothing was retrained.
