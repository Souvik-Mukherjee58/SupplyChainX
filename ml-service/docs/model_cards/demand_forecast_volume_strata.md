# Demand Forecast: Performance Across Sales Volumes

Companion to [demand_forecast.md](demand_forecast.md). That card measures the model on the 50 best-selling SKUs it was trained on. A tenant's catalogue is mostly not best sellers, so this card measures the served forecast for every kind of SKU.

## How it is measured

- **Harness:** `ml-service/scripts/forecast_backtest.py`, run from `ml-service/` with `python -m scripts.forecast_backtest --out <file>`. It needs the dataset in `ml-service/data/raw/`, which is not in git.
- **Data:** UCI Online Retail II (CC BY 4.0), cleaned as for training (cancellations dropped, bulk lines capped at 500).
- **Strata,** decided on data before the first forecast origin only (leak-free). A SKU needs at least 26 weeks from its first sale. It is **intermittent** if its average interval between demand weeks is above 1.32 weeks (Syntetos-Boylan). The other SKUs are split into terciles of mean weekly quantity: **slow**, **medium**, **fast**. A seeded sample (seed 42) of 40 SKUs per stratum is drawn.
- **Rolling origin:** the last 4 non-overlapping 4-week windows. Each forecast sees only the weeks before its origin, giving 160 forecasts per stratum.
- **Metrics,** pooled per stratum. WAPE is sum of absolute errors over sum of actuals. MASE is MAE over the SKU's in-sample one-step naive MAE, averaged. Bias is sum of (forecast − actual) over sum of actuals; negative means under-forecast.
- **Baselines:** seasonal naive (repeat the last 4 weeks, the training baseline) and an 8-week moving average.
- **Regression test:** `ml-service/tests/test_forecast_volume_strata.py` runs the same backtest on the committed sample (`ml-service/tests/fixtures/forecast_strata.json`) through the committed artifact. It fails if WAPE or bias leaves the tolerances, or if the model falls behind either baseline by more than 0.02 WAPE.

## What was wrong (F9)

The model learned demand levels from the 50 best sellers, whose average is about 369 units a week. Tree models cannot predict outside the levels they were trained on, so slow and intermittent SKUs were forecast as if they sold like best sellers. Measured on the served model before the fix ([before](../../../docs/evidence/sde3/F9-backtest-before.json)):

| Stratum      | WAPE  | MASE  | Bias   | 8-week MA WAPE | Seasonal naive WAPE |
| ------------ | ----- | ----- | ------ | -------------- | ------------------- |
| slow         | 3.350 | 3.36  | +2.871 | 0.803          | 0.969               |
| medium       | 1.678 | 1.52  | +0.913 | 0.851          | 1.057               |
| fast         | 0.640 | 1.13  | −0.049 | 0.548          | 0.686               |
| intermittent | 4.144 | 80.31 | +3.135 | 0.891          | 1.188               |

A slow mover was forecast at almost four times its real demand, which drives auto-reorders to order far too much.

## The fix, chosen by the backtest

Candidates run in the same harness ([before/after evidence](../../../docs/evidence/sde3/F9-backtest-after.json)):

- **Level normalisation (chosen):** scale the SKU's weekly history to the training panel's average level, forecast there, and scale the forecast back (`app/inference.py::level_scale_for`). The scale factor uses the SKU's mean weekly demand over its observed history.
- Level normalisation using the mean of the last 8 weeks: similar WAPE, larger under-forecast bias.
- Routing low-volume and intermittent SKUs to the 8-week moving average: lower bias, worse WAPE and MASE than normalisation in every stratum.
- Normalisation with intermittent SKUs routed to the moving average: worse than normalisation alone for intermittent SKUs.
- Retraining on all strata was not tried overnight: it changes the registered artifact and needs a promotion decision by the owner.

Served model after the fix:

| Stratum      | WAPE  | MASE  | Bias   | 8-week MA WAPE | Seasonal naive WAPE |
| ------------ | ----- | ----- | ------ | -------------- | ------------------- |
| slow         | 0.770 | 0.669 | −0.261 | 0.803          | 0.969               |
| medium       | 0.784 | 0.688 | −0.289 | 0.851          | 1.057               |
| fast         | 0.532 | 0.842 | −0.266 | 0.548          | 0.686               |
| intermittent | 0.868 | 0.536 | −0.493 | 0.891          | 1.188               |

## Limits that remain

- **It under-forecasts.** Bias is about −26% to −29% for regular SKUs and −49% for intermittent ones. Part of this is the test window: the last 16 weeks of the dataset run into the pre-Christmas peak, and both baselines under-forecast too (−9% to −31%). Even so, the model under-forecasts more than the moving average. Reorders rely on safety stock and the reorder point to absorb it, and an owner should review this before relying on the forecast for low-stock decisions.
- **It is only modestly better than an 8-week moving average** (0.01 to 0.07 WAPE). For slow and intermittent SKUs, WAPE between 0.77 and 0.87 means individual weekly forecasts are often far off. Use them as rough demand levels, not week-by-week plans.
- **Fast movers changed too.** WAPE improved (0.640 to 0.532), but bias moved from −5% to −27%, because their history is now also scaled to the panel's average.
- **One dataset, one period.** All numbers come from one UK online retailer over 2009–2011. A tenant with different seasonality or volumes may see different results. Rerun the harness on their history before relying on it.
- **Prediction intervals** are still the training residual quantiles scaled to the SKU's level; their coverage across strata was not measured here.
