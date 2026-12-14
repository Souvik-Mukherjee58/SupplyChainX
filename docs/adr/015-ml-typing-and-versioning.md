# ADR-015: Strict Typing, Ruff C901, Stateless Bundle & Versioned ML API

## Status

Accepted

## Context

In `ml-service`, model schemas relied on mixed-case attribute names (`N815`), `registry.py` and `forecast_io.py` caught broad `Exception`, `create_app()` held inline inference loops exceeding cyclomatic complexity 10, `mypy --strict` reported 20 errors across missing stubs and untyped definitions, and endpoints had no `/v1` prefix or backend-aligned error envelope.

## Decision

1. Configure `ruff` (`E,F,W,I,B,UP,SIM,C90` `max-complexity = 10`, `N,RET,PTH,ERA,BLE,TRY`) and `mypy --strict` (`pandas-stubs`, `types-requests`) in `ml-service/pyproject.toml`, gated in CI (`ml-tests`).
2. Introduce a typed domain exception hierarchy in `ml-service/app/exceptions.py::MlServiceError` (`RegistryIntegrityError`, `RegistryCasError`, `AuthenticationError`, `AccessForbiddenError`, `ModelUnavailableError`, `DetectorNotFittedError`, `DataValidationError`) eliminating broad `except Exception` catches and `TRY003` inline strings.
3. Convert request/response Pydantic models to `ml-service/app/schemas.py::CamelModel` (`alias_generator=to_camel`, `populate_by_name=True`) plus `HealthResponse` and `ApiErrorResponse` (`{ success, data, error, meta }`), preserving 100% JSON contract compatibility with `shared/ml-contracts.schema.json`.
4. Encapsulate artifact lifecycle and scoring inside `ml-service/app/inference.py::ModelRegistryBundle` (`run_demand_forecast`, `run_delivery_delay`, `run_inventory_anomaly`) stored on `app.state` with injected `Settings`, exposing both `/v1/*` versioned routes and unprefixed routes cleanly via `ml-service/app/main.py::create_app`.

## Consequences

- Zero broad `except` blocks, zero module-level mutable state, 0 `mypy --strict` errors across 15 source files, and 0 `ruff` warnings across `app/` and `scripts/`.
- Unprefixed routes maintain drop-in backward compatibility while `/v1/*` establishes clean API versioning and uniform error envelopes across Express and FastAPI.
