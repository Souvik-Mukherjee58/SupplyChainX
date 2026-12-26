# Overnight 7: decisions made without the owner

## D1. E1: every caller of `ratio()` becomes null on an empty denominator

`ratio()` has four callers, all in `aggregateAnalytics`: `stockoutRate`, `fulfilmentRate` (and its alias `fillRate`), `onTimeDeliveryRate` and `inventoryTurnover`. None of them has an empty denominator where 0 is the true answer:

- `stockoutRate` with no stock positions, `fulfilmentRate` with nothing ordered and `onTimeDeliveryRate` with no deliveries are "not measurable", not "0%".
- `inventoryTurnover` with zero inventory value is undefined too (COGS over nothing; with COGS > 0 it would be infinite), so it is also null, and the card shows N/A.

`ratio()` itself returns null, so no caller can keep the old 0 by accident. A zero numerator over a non-empty denominator stays a real 0 (tested: one late delivery out of one is 0%).

## D2. E1: the API change is additive in type only

The fields keep their names and positions; a rate with nothing to measure is `null` instead of `0`. This matches how `forecastAccuracyRate` and `deliveryDelayAccuracyRate` already report "not measurable", so clients that handle those already handle the new nulls. `docs/openapi.json` does not declare the overview's response body (it is generated from the request schemas only), so it is unchanged; the frontend's `AnalyticsKpisDto` type now declares the rates as `number | null`. The CSV export writes `N/A`, as it already did for forecast accuracy.
