# Model Card: Weekly Demand Forecast (`demand_forecast`)

- **Active Version**: `v20261211190418`
- **Served Model**: `xgboost` (`is_baseline=False`)
- **Promotion Decision**: xgboost beat seasonal_naive by 24.65% WAPE and won 4/4 folds
- **Primary Metric (Pre-declared)**: `WAPE` + `MASE` vs `seasonal_naive` (`>= 5%` WAPE improvement and `>= 3/4` folds won required for ML promotion)
- **Secondary Metrics**: `MAE`, `RMSE` (`sMAPE` reported only, not used for selection)
- **Granularity & Target Transform**: Weekly SKU demand (`W-MON`), `log1p` target for tree models
- **Training Seed**: `42`
- **Dataset**: UCI Online Retail II (CC BY 4.0) — `1041670` cleaned rows
- **Outlier & Bulk Order Rule**: Flagged & capped single invoice lines `Quantity > 500` (`969` lines capped)
- **Sparse SKU Filter Rule**: Keep top `50` SKUs with `>= 26` active weeks, `>= 52` span weeks, and mean weekly qty `>= 5.0` (`1939` eligible of `4916`)
- **Feature Matrix Rows**: `4900` weekly SKU observations (`lag_1w`, `lag_2w`, `lag_4w`, `lag_8w`, `rolling_mean_4w`, `rolling_std_4w`, `rolling_mean_8w`, `week_of_year`, `month`)

## Overall Walk-Forward OOF Metrics & 80% Interval Coverage (Measured)

| Model | WAPE | MASE | MAE | RMSE | sMAPE (%) | q10 | q90 | Empirical 80% Coverage |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| seasonal_naive | 0.5942 | 1.0 | 235.1725 | 346.8902 | 62.6483 | -367.7 | 396.9 | 0.8 |
| random_forest | 0.4504 | 0.7581 | 178.2835 | 268.6316 | 50.1255 | -165.3931 | 377.0777 | 0.8 |
| xgboost **(served)** | 0.4477 | 0.7535 | 177.2136 | 263.034 | 50.0712 | -178.2778 | 366.3088 | 0.8 |

## Per-Fold Walk-Forward Metrics (4 Folds x 4 Weeks)

| Fold | Model | WAPE | MASE | MAE | RMSE | sMAPE (%) |
|---:|---|---:|---:|---:|---:|---:|
| 1 | seasonal_naive | 0.6317 | 1.0 | 223.68 | 340.3234 | 59.9224 |
| 1 | random_forest | 0.4659 | 0.7375 | 164.9692 | 247.3028 | 50.8202 |
| 1 | xgboost | 0.4594 | 0.7272 | 162.6636 | 250.1514 | 50.4064 |
| 2 | seasonal_naive | 0.5952 | 1.0 | 224.44 | 320.4693 | 63.3953 |
| 2 | random_forest | 0.441 | 0.7409 | 166.298 | 239.7799 | 49.4191 |
| 2 | xgboost | 0.4644 | 0.7802 | 175.1124 | 241.8039 | 51.824 |
| 3 | seasonal_naive | 0.5908 | 1.0 | 240.03 | 353.6769 | 63.2213 |
| 3 | random_forest | 0.4512 | 0.7638 | 183.327 | 276.8072 | 51.056 |
| 3 | xgboost | 0.4568 | 0.7732 | 185.5891 | 280.8958 | 51.063 |
| 4 | seasonal_naive | 0.5666 | 1.0 | 252.54 | 371.1107 | 64.0541 |
| 4 | random_forest | 0.4455 | 0.7862 | 198.54 | 305.5756 | 49.2066 |
| 4 | xgboost | 0.4162 | 0.7345 | 185.4893 | 277.1287 | 46.9914 |

## Limitations & Honest Evaluation Notes
- If no ML model clears both `>= 5%` WAPE reduction and `>= 3/4` folds won over `seasonal_naive`, the registry explicitly serves the `seasonal_naive` baseline rather than overclaiming ML lift.
- Prediction intervals use empirical out-of-fold `[q10, q90]` residual quantiles scaled by `sqrt(horizon_week)`.
