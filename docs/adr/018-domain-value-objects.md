# ADR-018: Money, Quantity and DateRange Value Objects

## Status

Accepted

## Context

ADR-003 fixed money as integer paise and quantities as integers, but the arithmetic was raw `number` maths spread across inventory valuation, procurement line totals, goods receipt and the reorder workflow. A single `+=` on a non-integer, or a subtraction below zero, would corrupt the ledger silently.

## Decision

1. `backend/src/domain/money.js::Money` holds non-negative integer minor units and a three-letter currency. It offers `add`, `subtract` (refuses to go negative), `times(Quantity)`, `averagePer(Quantity)` (BigInt half-up) and `proportional(take, ofTotal)` (BigInt floor). Mixing currencies throws.
2. `backend/src/domain/quantity.js::Quantity` holds a non-negative safe integer; `subtract` below zero throws `INSUFFICIENT_STOCK`.
3. `backend/src/domain/dateRange.js::DateRange` is an inclusive UTC range that refuses inverted bounds. `DateRange.trailingDays(n)` replaces the forecast history cutoff, which is exactly equivalent because UTC has no DST.
4. Valuation (`backend/src/modules/inventory/movementMath.js::applyMovementDelta`), procurement line totals, goods receipt and the reorder draft (`backend/src/utils/money.js::computeLineTotalPaise`) all go through these objects. Rounding is unchanged: the property tests in `backend/tests/unit/property-invariants.test.js` and `backend/tests/unit/value-objects.test.js::"proportional shares of a split never exceed the whole (property)"` pin it.

## Rejected

- Adding a `DateRange` check to analytics filters. The analytics query schema accepts `startDate > endDate` and today returns an empty result; throwing would turn a `200` into a `400`, which is an API change.

## Consequences

- Money and quantity maths outside the value objects is limited to reading `.toMinor()` / `.toNumber()` for persistence.
- Each object is frozen, so callers cannot mutate a computed value in place.
