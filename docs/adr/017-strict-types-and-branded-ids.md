# ADR-017: Strict Compiler Flags and Branded Identifiers

## Status

Accepted

## Context

`tsconfig.check.json` already ran `strict`, `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` over `backend/src`, `frontend/src` and `shared`. Two classes of bug were still invisible to the checker:

- reading an index signature with dot access (`req.params.id`, `payload.orgId`) silently assumes the key exists;
- every identifier was a plain `string`, so an `orgId` could be passed where a `userId` or a warehouse id was expected.

## Decision

1. Add `noImplicitOverride` and `noPropertyAccessFromIndexSignature`. Index-signature reads use bracket access, Mongo filters are built as object literals instead of mutated `Record<string, unknown>`, overriding methods carry `@override`, and Express `Locals` is declared once in `backend/src/types/express.d.ts`.
2. Introduce branded identifiers in `shared/ids.js::OrgId`, `shared/ids.js::UserId`, `shared/ids.js::WarehouseId`, `shared/ids.js::ShipmentId` and `shared/ids.js::SkuId`. Each has one constructor that validates the shape, and the single brand cast lives in `shared/ids.js::brand` (type escape #3 in [type-escapes.md](../quality/type-escapes.md)).
3. Brand the auth context and the service actor (`backend/src/types/common.js::ServiceActor`), and brand the warehouse and shipment ids in `backend/src/modules/warehouses/service.js::warehouseService` and `backend/src/modules/shipments/service.js::shipmentService`. Controllers build the brands from params Zod has already validated (24-hex ObjectIds always satisfy the brand pattern), so no new runtime failure is possible.
4. Keep the inline type-escape budget at ≤ 5. Four casts are documented; the `as const` that `validate()` briefly used was replaced by a declared `ReadonlyArray` annotation.

## Not done (owner decision needed)

`SkuId` is defined but not applied to service signatures. Its pattern (`^[A-Za-z0-9][A-Za-z0-9._-]{1,47}$`) is stricter than the product schema, which accepts any 2–48 character SKU. Branding existing SKUs could throw on data the API accepted earlier. Options: (a) relax `SkuId` to the product schema's rule and apply it; (b) tighten the product schema (an API contract change, per hard rule 9); (c) leave SKUs unbranded.

## Consequences

- `npm run typecheck` reports 0 errors with all four extra flags.
- A token without a valid `orgId` claim is rejected as `401 UNAUTHORIZED` by `authenticate`, where it used to produce a user with an empty org id. Tokens are only minted by this service with that claim, so legitimate traffic is unaffected.
