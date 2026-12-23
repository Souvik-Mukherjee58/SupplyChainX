# ADR-021: Frontend Form Schemas Checked Against the API Schemas

## Status

Accepted

## Context

`frontend/src/schemas/index.js` validates forms before submit, and the backend validates the same payloads with its own Zod schemas. The two can drift: a rule loosened on one side lets users submit values the API rejects, and a rule tightened on one side blocks valid input.

Sharing one schema is not a good fit. Forms are flat and string-typed (they use `z.coerce`, plus defaults for empty inputs), while payloads nest (`location.city`, `contact.email`, `items[]`).

## Decision

1. Keep separate schemas, and check them with `backend/tests/contracts/form-schema-parity.test.js::"has no divergence beyond the documented list"`.
2. The test flattens both schemas (including nested paths, discriminated unions and nullable leaves) and compares type, enum, format, pattern, bounds and required, field by field, with a map for renamed fields.
3. Every intentional divergence (33) is listed in the test, grouped by reason. `"has no stale entries in the documented list"` fails when one stops being true.

## Known divergences to fix in the UI (owner decision, no behaviour change made)

- `login.password`: the form has no 128-character maximum, while the API has one.
- `movement.quantity`: the form allows `0` and negatives, while the API requires `> 0`.

In both cases the API rejects the request with an inline `VALIDATION_ERROR`, so no bad data is stored.

## Defect found while testing (resolved by ADR-036)

In the movement form, an empty "Unit Cost (Paise, optional)" input was coerced from `''` to `0` and sent as `unitCostPaise: 0`, so a receipt or adjustment entered without a cost was valued at zero instead of the product's cost. It was reported rather than changed at the time. [ADR-036](036-blank-numeric-input-means-not-provided.md) resolves it, together with the same defect in the requisition and product forms (and a hard-coded ₹10 default cost in the requisition form).
