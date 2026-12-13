# ADR-011: Dependency-Cruiser Architectural Layering & Tenant Repository Scoping

## Status

Accepted

## Context

As SupplyChainX grew across 15 backend modules and 3 BullMQ workflows, several domain services and workflow helpers directly imported Mongoose models (`queues/models.js`, `anomalies/model.js`, `procurement/model.js`, `shipments/model.js`, `suppliers/model.js`). That bypassed repository encapsulation and risked unscoped queries or cross-layer coupling.

## Decision

1. Enforce strict directional layering via [.dependency-cruiser.cjs](file:///a:/SupplyChainX/.dependency-cruiser.cjs) (`npm run layer-check`) and `madge --circular` (`npm run circular-check`):
   - `routes.js` cannot import `model.js` or `repository.js`.
   - `controller.js` cannot import `model.js` or `repository.js`.
   - `*service.js`, `*Service.js`, `*Helpers.js`, and `workflows/*.js` cannot import `express`; they accept plain values plus `ServiceActor` (`backend/src/types/common.js::ServiceActor`).
   - Only `repository.js`, `model.js`, `models.js`, and `backend/src/config/db.js` may import Mongoose model files (`no-direct-model-outside-repositories`).
   - `repository.js` cannot import controllers, routes, services, or `express`.
2. Centralize tenant filter construction behind `backend/src/utils/tenantScope.js::scopedOrgFilter` and `backend/src/utils/tenantScope.js::scopedByIdFilter`, validating non-empty verified actor `orgId` and overriding any accidental caller property.

## Consequences

- `depcruise` verifies 175 modules and 545 dependencies with 0 violations on every PR and push.
- Services remain transport-agnostic and unit-testable with repository mocks.
- Tenant isolation holds structurally at the repository boundary rather than relying on per-query discipline.
