# Overnight 7: decisions made without the owner

## D1. E1: every caller of `ratio()` becomes null on an empty denominator

`ratio()` has four callers, all in `aggregateAnalytics`: `stockoutRate`, `fulfilmentRate` (and its alias `fillRate`), `onTimeDeliveryRate` and `inventoryTurnover`. None of them has an empty denominator where 0 is the true answer:

- `stockoutRate` with no stock positions, `fulfilmentRate` with nothing ordered and `onTimeDeliveryRate` with no deliveries are "not measurable", not "0%".
- `inventoryTurnover` with zero inventory value is undefined too (COGS over nothing; with COGS > 0 it would be infinite), so it is also null, and the card shows N/A.

`ratio()` itself returns null, so no caller can keep the old 0 by accident. A zero numerator over a non-empty denominator stays a real 0 (tested: one late delivery out of one is 0%).

## D2. E1: the API change is additive in type only

The fields keep their names and positions; a rate with nothing to measure is `null` instead of `0`. This matches how `forecastAccuracyRate` and `deliveryDelayAccuracyRate` already report "not measurable", so clients that handle those already handle the new nulls. `docs/openapi.json` does not declare the overview's response body (it is generated from the request schemas only), so it is unchanged; the frontend's `AnalyticsKpisDto` type now declares the rates as `number | null`. The CSV export writes `N/A`, as it already did for forecast accuracy.

## D3. E2: the band "stopping halfway" was the chart's entry animation, not the data

The raw response for the reproduced case (7 weeks at 3 a week, 14-day horizon, as of 2026-12-26; `docs/evidence/overnight-7/E2-forecast-response-before.json`) has two weekly points, both with valid bounds: `[0, 2.83]` and `[0, 3.99]`. The rendered band path spans the whole x axis. Recharts draws an Area through a clip rectangle that grows from left to right over about 1.5 s, and restarts it whenever the chart re-lays out (a resize, a full-page screenshot). A capture taken during that animation shows the band cut off part way, or missing: the "before" screenshot shows no band at all for that reason. The fix is in the chart: the forecast Area and Line no longer animate, so the band is always drawn whole. The mapping is also made strict: a week whose bounds are missing, non-numeric, out of order or do not contain the prediction has no interval, and if any plotted week has none, no band is drawn and a caption says why.

## D4. E2: "reliable" means 8 weeks, mirrored from the ML service

The ML service's `status` is `insufficient_history` below 2 weeks (`MIN_HISTORY_WEEKS`) and `low_history` below 8 (`FULL_HISTORY_WEEKS`). The response does not carry those thresholds, so the frontend keeps them as constants (`src/utils/forecastChartData.js`), and a unit test reads `ml-service/app/demand_forecast.py` to fail if they drift. Adding them to the ML response would change the ML contract (and its parity tests) for two constants; not worth it.

## D5. E2: the existing history messages are kept word for word

Existing unit and e2e tests assert the "Not enough sales history to forecast …" and "Based on only N weeks of history; treat this forecast with caution." sentences. Both stay unchanged; the new notice adds the heading "Not enough history for a reliable forecast" and a line with how much history exists and how much is needed. The low-history notice is now the same bordered panel as the insufficient one, above the KPI cards and the chart.

## D6. E2: the chart is titled weekly

The model is weekly, so the chart said "Daily Forecast" wrongly. It is now "Weekly Forecast & 80% Prediction Interval", with the caption "Each point is the predicted total for the week starting on its date", dots on every point, a "Week of …" tooltip label, and value labels and x-axis padding when there are four weeks or fewer.
