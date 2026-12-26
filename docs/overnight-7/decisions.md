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

## D7. E3: measured first on views the existing backtest does not have

The backtest scores only series with at least 26 weeks of history, and its held-out window (the last 4 origins, ending November 2011) has no weeks 50–53. `scripts/calendar_eval.py` adds two views on the same committed sample: December 2010 (origins whose 4 weeks reach ISO weeks 50–52, scored on those weeks only) and low history (the same origins with histories cut to 4, 7, 12 or 20 weeks). The "before" run uses an override with no shrinkage and reproduces the registry's recorded held-out numbers (slow 0.8283, medium 0.7018, fast 0.5387, intermittent 0.7385).

## D8. E3: shrink the calendar toward a calendar-neutral prediction, ramped over 26 weeks

Of the brief's options, shrinking toward zero by history length was taken (ADR-053): it is continuous (no jump at a threshold), needs no retraining, and leaves series with enough history exactly as they were. The ramp length was chosen on the tuning window only, applying the brief's acceptance rule there (no stratum's WAPE worse, pooled bias no worse); 52 and 39 weeks failed it, 26 weeks passed and beat a hard cut-off at 26. The registered artifact is not changed: the default lives in `app/calendar_shrinkage.py`, and an artifact may override it.

## D9. E3: status Fixed, with two costs reported

All three acceptance checks pass on held-out data: the week-52 case forecasts 1.67 / 1.78 instead of 0.01; held-out WAPE is unchanged in every stratum; bias is unchanged overall. Two costs are reported, not hidden: on UCI's own SKUs, short-history forecasts get worse (their calendar is the real one), and series with 26 weeks or more still get UCI's calendar in full, because the model has no feature for a tenant's own seasonality.

## D10. E3: the failing tests were recorded against the old forecast code

The E3 tests were written alongside the module they import. To record a real failure, they were run with `demand_forecast.py` and `explain.py` restored from `HEAD` (`docs/evidence/overnight-7/E3-tests-before.txt`: 4 failed, including the week-52 test at 0.01), then the change was put back.

## D11. CI: two runs failed on a formatting error in an evidence file

The CI runs on `525589a` (51923197525) and `7d81cf6` (51937683012) failed `lint-typecheck-audit` at `format:check`: `docs/evidence/overnight-7/E2-ml-raw-response.json` held a Python traceback (the reproduction script had been run from the wrong directory), and three new docs were not Prettier-formatted. The file was regenerated with the real response (from the pre-E3 code) and the docs formatted in `a385929`; no gate was changed. Every other job was skipped in those runs because they depend on that one.

The run on `a385929` (51939077176) then failed the same job at the 250-line check, which also covers `ml-service/scripts`: the model-card generator had reached 254 lines with the new calendar section. The section was shortened to two lines (the generator is 248 lines), and the CI line check was run locally before pushing. The limit was not changed.

## D12. Merge of main (design tokens, PR #11) into this branch

`origin/main` (`c21c730`, PR #11) was merged in with a merge commit: no rebase and no force-push. Only `ForecastResultSection.jsx` conflicted. The resolution keeps the E2 structure (the chart in `ForecastChart.jsx`, the `HistoryNotice` panel and its wording, the thresholds from `forecastChartData.js`) and takes main's tokens: the notice's amber classes became `border-warning/30 bg-warning-soft text-warning-strong`, the same classes main uses for its insufficient-history message. `DashboardWidgets.jsx` merged cleanly: main's token classes plus E1's `percentOrNa`.

`ForecastChart.jsx` (new on this branch, so main never converted it) now uses the card tokens and the `chartTheme.js` helpers (`GRID_PROPS`, `AXIS_PROPS`, `TOOLTIP_PROPS`, `LINE_CURSOR`, `CHART_SERIES.primary`, with main's band opacity of 0.15). For the E2 value labels, a `POINT_LABEL` helper was added to `chartTheme.js` with `fill: var(--foreground)`. This also fixes the low-contrast default grey of the labels in dark mode, which was listed as open.

Test first: `tests/unit/chart-theme.test.js` gained `ForecastChart.jsx` in its no-hex list, `--foreground` among the required tokens, and a new test that scans all of `frontend/src` for raw colour classes and `dark:` variants. The test failed first, with every violation in `ForecastChart.jsx` (`M-tokens-before.txt`), then passed (`M-tokens-after.txt`). The check is stricter than before and replaces the one-off grep in the design-system report; nothing was loosened.

The new screenshots are prefixed `merged-`, in four modes (light, dark, light with high contrast, dark with high contrast). The E1/E2 screenshots from before the merge keep their names. An axe `color-contrast` scan of every merged view found no violations (`merged-axe-color-contrast.json`).
