# ADR-020: Zod ↔ Pydantic Parity for the ML Contracts

## Status

Accepted (one open owner decision below)

## Context

The backend built ML request bodies and read ML responses through hand-written JSDoc typedefs. `shared/ml-contracts.schema.json` listed required response fields, but nothing compared field types, bounds or enums with the Pydantic models in `ml-service/app/schemas.py::ForecastRequest` and its siblings.

## Decision

1. `ml-service/scripts/export_contract_schemas.py::build_contracts` exports each `/v1` request (validation mode, what ML accepts) and response (serialization mode, what ML emits) to `shared/ml-pydantic-contracts.json`. `ml-service/tests/test_contract_export.py::"test_committed_pydantic_contract_export_is_current"` fails when the file is stale.
2. `backend/src/integrations/mlContracts.js::mlForecastResponseSchema` and its five siblings mirror those models in Zod. The backend typedefs `MlForecastPayload`, `MlDelayResponse` and `MlAnomalyResponse` now alias the inferred types.
3. `backend/tests/contracts/ml-contract-parity.test.js::"matches field names, types, required fields, enums and bounds (except listed differences)"` compares both sides after resolving `$ref`s and ignoring Zod's implicit safe-integer bounds. Allowed differences are listed and must stay real.
4. Runtime parsing of ML responses is **not** added. It would change failure behaviour (today a partial response degrades; strict parsing would raise `ML_SERVICE_ERROR`).

## Allowed differences — owner decision

The backend narrows two free-text fields to the only values `ml-service/app/inference.py::ModelRegistryBundle` emits:

| Field                                 | Backend                         | ML declared |
| ------------------------------------- | ------------------------------- | ----------- |
| `delivery_delay.response.riskLevel`   | `low \| medium \| high`         | `str`       |
| `inventory_anomaly.response.severity` | `normal \| warning \| critical` | `str`       |

Options: (a) add `Literal[...]` to the Pydantic models, which changes the ML service's published schema but not its output; (b) keep the narrowing on the backend only (current state). Under hard rule 9 the contract change is left to the owner.
