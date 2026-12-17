# ADR-019: One Error-Code Catalog Shared by Backend, Frontend and ML Service

## Status

Accepted. Point 2 (generated copies) is superseded by [ADR-026](026-shared-package-single-source.md).

## Context

Error codes were string literals in about 30 backend files, the ML service's exception classes and the frontend client. Nothing stopped a typo (`NOT_FOUN`) or a code one service emitted and another did not recognise.

The services were also built from separate Docker contexts (`./backend`, `./frontend`, `./ml-service`), so runtime code could not import `../shared`.

## Decision

1. `shared/errorCodes.js::ERROR_CODE_CATALOG` is the single list: code, HTTP status, family (`4xx`, `5xx`, `client`) and, for codes no source emits directly (`HTTP_404`, `HTTP_405`), `reachable: false` with a note.
2. ~~Generated copies in each service~~. Since ADR-026 there are no copies: the data lives in `shared/errorCodes.json`, which `shared/errorCodes.js::ERROR_CODE_CATALOG` imports and `ml-service/app/error_catalog.py::_load_known_codes` reads.
3. Runtime enforcement:
   - backend `AppError` resolves its code through `shared/errorCodes.js::errorCode`, which throws on an uncatalogued code;
   - the frontend client's fallback codes use the same accessor;
   - every `MlServiceError` subclass is checked at definition time by `ml-service/app/error_catalog.py::assert_known_code`.
4. Tests:
   - `backend/tests/contracts/error-catalog.test.js::"every code emitted by backend, frontend, or ml-service exists in the catalog"`
   - `backend/tests/contracts/error-catalog.test.js::"every catalogued code is emitted somewhere or documented as unreachable"`
   - `ml-service/tests/test_error_catalog.py::"test_subclass_with_uncatalogued_code_fails_at_definition"`

## Consequences

- Adding a code means editing `shared/errorCodes.json` and nothing else.
- `docs/openapi.json` enumerates exactly the server-side codes (ADR-022).
