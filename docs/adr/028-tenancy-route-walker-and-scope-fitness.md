# ADR-028: Tenancy Is Proven Per Route and Enforced Per Query

## Status

Accepted. Extends [ADR-002](002-multi-tenancy.md).

## Context

`backend/tests/integration/tenant-isolation.test.js` already proved that another org's id gets a 404 on a hand-written list of routes. Nothing proved the list was complete: a new `:id` route could ship without a cross-org test. Nothing stopped a repository query from dropping its `orgId` filter either. At the start of this work two routes were missing from the list: the supplier document upload and download.

## Decision

1. **Route walker.** `backend/tests/integration/tenant-isolation.test.js::"every parameterised route the app mounts has a cross-org case"` lists every templated path in the OpenAPI document generated from the live router (`backend/scripts/generateOpenApi.js::buildOpenApiDocument`). It fails if any method and path pair has no cross-org case. Each case also asserts the 404 body carries `data: null`, so no partial record leaks. The two missing document routes now have cases: the upload sends a real PDF so the request reaches the tenancy check.
2. **Query fitness.** `backend/tests/contracts/tenant-scope-fitness.test.js` parses every `*repository.js` with acorn. Every Mongoose query must take a filter that is provably org-scoped: one of the scope helpers, an object with `orgId`, a spread of one of these, a ternary whose branches are both scoped, a local helper that returns one, or a pipeline whose first stage is a scoped `$match`. Deliberately cross-org queries are listed in `ALLOWED_UNSCOPED`, each with its reason, and a stale entry fails the test. These are: login by email; refresh-token and invite lookups by secret hash; the worker's outbox, idempotency ledger and infra metrics.
3. The low-stock pipeline (`backend/src/modules/inventory/repository.js`) restates `orgId` in its first `$match`, instead of relying on the caller's filter.

## Proof

Replacing `scopedByIdFilter(id, orgId)` with `{ _id: id }` in `supplierRepository.findByIdAndOrg` fails the fitness test, naming `suppliers/repository.js:Supplier.findOne (line 27)`. The cross-org document cases return 404 with `data: null`.

## Consequences

A new repository query either filters by org or needs a reasoned allowlist entry, which shows up in review. A new parameterised route needs a cross-org case before CI passes.
