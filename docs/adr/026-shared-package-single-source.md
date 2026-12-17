# ADR-026: `shared/` Is a Package, and the Only Copy of Every Cross-Service Value Set

## Status

Accepted. Supersedes point 2 of [ADR-019](019-error-code-catalog.md).

## Context

At baseline ([before.md](../quality/before.md)) there were four copies of the error-code catalog: `shared/errorCodes.js`, `backend/src/shared/errorCodes.js`, `frontend/src/shared/errorCodes.js` and the generated `ml-service/app/error_codes.json`. A sync script kept them in step. The copies existed because every Docker build used its own service directory as the build context, so images could not reach `../shared`.

`scripts/find-duplicate-enums.js` also found 14 closed literal sets defined in more than one file ([duplicate-enums.txt](../evidence/baseline/duplicate-enums.txt)): roles, requisition, PO, shipment and anomaly statuses, movement types, carrier codes, ML model names, notification types, DLQ statuses, alert-recipient role groups and query booleans.

## Decision

1. `shared/package.json` declares `@supplychainx/shared`. Backend and frontend depend on it as `file:../shared`, so `npm ci` links it and imports read `@supplychainx/shared/errorCodes`, `.../ids` or `.../domain`.
2. Every image builds from the repository root (`docker-compose.yml`, `render.yaml` `dockerContext: .`). Each Dockerfile copies `shared/` to `/shared`, the same position relative to `/app` that `shared/` has relative to each service in the repo, so `file:../shared` resolves in the image too. A root `.dockerignore` allowlists only what the Dockerfiles copy.
3. Data needed by Python lives in JSON next to the JS module: `shared/errorCodes.json` (imported by `shared/errorCodes.js::ERROR_CODE_CATALOG`) and `shared/mlModelNames.json` (imported by `shared/domain.js::ML_MODEL_NAMES`). The ML service reads the same files through `ml-service/app/shared_catalog.py::load_shared_json`.
4. Closed value sets live in `shared/domain.js`: `ROLES`, `MOVEMENT_TYPES`, `REQUISITION_STATUSES`, `PO_STATUSES`, `SHIPMENT_STATUSES`, `CARRIER_CODES`, `ANOMALY_STATUSES`, `ANOMALY_SEVERITIES`, `ML_MODEL_NAMES`, `NOTIFICATION_TYPES`, `DLQ_STATUSES`, `INVENTORY_ALERT_ROLES`, `SHIPMENT_ALERT_ROLES` and `BOOLEAN_STRINGS`. Mongoose models, Zod schemas and frontend forms import them. `UserRole` is derived from `ROLES` rather than written out again.
5. The sync script and all copies are deleted. `npm run shared:check` now runs `scripts/find-duplicate-enums.js --check`, which fails when any literal set of two or more members appears in two files.

## Proof

- `backend/tests/contracts/error-catalog.test.js::"every code emitted by backend, frontend, or ml-service exists in the catalog"` (used but not defined)
- `backend/tests/contracts/error-catalog.test.js::"every catalogued code is emitted somewhere or documented as unreachable"` (defined but not used)
- `backend/tests/contracts/error-catalog.test.js::"exists only in shared/: no service carries its own copy of the catalog"`
- `backend/tests/contracts/error-catalog.test.js::"every closed value set (roles, statuses, carriers) is defined once, in shared/domain.js"`
- `ml-service/tests/test_error_catalog.py::test_known_codes_are_exactly_the_shared_json_codes`, `test_no_catalog_copy_lives_inside_ml_service`, `test_model_names_come_from_shared_json`

Running the two catalog tests against deliberate faults (an extra unused entry in `errorCodes.json`, then an `AppError` with an uncatalogued code) failed each one with the offending code named.

## Consequences

- Adding an error code or a status is a one-file change.
- Building an image needs the repository root as context. Building from a service directory alone no longer works, by design.
- The Python service depends on `shared/` being present at `parents[2]` of `app/` (or `SCX_SHARED_DIR`). The ML Dockerfile copies it, and `ml-service/tests/test_error_catalog.py::test_shared_dir_env_override` covers the override.
