# ADR-022: OpenAPI Generated from the Route Table and Zod Schemas

## Status

Accepted

## Context

There was no machine-readable API description. A hand-written spec would drift from the Zod schemas that actually validate requests.

## Decision

1. `validate()`, `authenticate()` and `requirePermission()` expose read-only `routeDoc` metadata on the middleware they return (`backend/src/middleware/validate.js::validate`). Request handling ignores it.
2. `backend/scripts/generateOpenApi.js::buildOpenApiDocument` builds the app with a throwaway config, walks Express's route table, and recovers mount prefixes from Express 4's RegExps. It converts params, query and body schemas with `z.toJSONSchema` (input mode), marks bearer security and `x-permission`, and enumerates the server-side codes from the catalog (ADR-019) in the error envelope.
3. `npm run openapi` writes `docs/openapi.json` (excluded from Prettier because it is generated). `backend/tests/contracts/openapi.test.js::"documents every path parameter declared in the route path"` and its siblings check completeness, and the staleness test fails when the committed file differs from a fresh render.

## Consequences

- 52 paths and 67 operations are documented (generator output on this commit); 25 operations carry a request body and 59 require bearer auth.
- Response bodies are described as the generic success/error envelope only; per-endpoint `data` schemas would need response Zod schemas, which do not exist yet.
