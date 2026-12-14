# ADR-013: Zero-Build Strict `// @ts-check` + JSDoc Typing Policy

## Status

Accepted

## Context

SupplyChainX uses plain JavaScript (`.js` ESM backend, `.jsx`/`.js` React/Vite frontend) with no TypeScript transpilation step (`no .ts/.tsx files` rule). Initially only 47 backend and 2 frontend files had `// @ts-check`, leaving 2,903 strict `tsc` type errors hidden.

## Decision

1. Require `// @ts-check` across 100% of `backend/src/**/*.js`, `shared/**/*.js`, and `frontend/src/**/*.{js,jsx}`, verified by `tsc -p tsconfig.check.json --noEmit` (`npm run typecheck`) with `strict: true`, `checkJs: true`, `noImplicitAny: true`, `noUncheckedIndexedAccess: true`, and `exactOptionalPropertyTypes: true`.
2. Forbid `{*}`, `{any}`, `Object`, and `Function` JSDoc types. Centralize reusable domain types, DTOs, Zod `z.infer` request types, queue payloads, and Socket.IO contracts in `backend/src/types/` (`common.js`, `entities.js`, `requests.js`) and `frontend/src/types/` (`api.js`, `operations.js`).
3. Limit explicit inline `@type` casts repo-wide to at most 5 documented entries in [type-escapes.md](file:///a:/SupplyChainX/docs/quality/type-escapes.md) (currently 2 entries: `backend/src/middleware/validate.js::getValidated` and `backend/src/modules/auth/service.js::signAccessToken`).

## Consequences

- Full IDE autocomplete and zero-runtime-overhead compile-time safety across backend and frontend without adding a TS build toolchain.
- Request schemas (`zod`) and static JSDoc types share a single source of truth via `z.infer` / `z.input`.
