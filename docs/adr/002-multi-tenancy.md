# ADR-002: Multi-Tenancy & Organization Scoping

## Status

Accepted

## Context

Multiple independent organizations share the same database cluster and API deployment. Any cross-tenant data leak or ID enumeration vulnerability is unacceptable.

## Decision

1. Every tenant-owned Mongoose schema defines a required, indexed `orgId` (`ObjectId`).
2. `orgId` is derived exclusively from the verified JWT (`req.user.orgId`), never from request body, query, or route parameters.
3. Every repository query (`find`, `findOne`, `findOneAndUpdate`, `findOneAndDelete`, `aggregate`) includes `orgId` in its filter. Accessing another org's resource ID returns `404 NOT_FOUND` rather than `403`, preventing resource existence probing.

## Consequences

- Automated tenant-isolation integration tests verify every `:id` endpoint across organizations returns `404`.
