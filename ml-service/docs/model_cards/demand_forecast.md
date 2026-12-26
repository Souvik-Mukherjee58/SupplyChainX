# Model Card: Weekly Demand Forecast (`demand_forecast`)

- **Active Version**: `v20261211193747`
- **Served Model**: `xgboost` (`is_baseline=False`)
- **Promotion Decision**: xgboost beat seasonal_naive by 23.28% WAPE and won 4/4 folds
- **Primary Metric (Pre-declared)**: `WAPE` + `MASE` vs `seasonal_naive` (`>= 5%` WAPE improvement and `>= 3/4` folds won required for ML promotion)
- **Secondary Metrics**: `uncapped_wape` (evaluated against uncapped actuals), `MAE`, `RMSE` (`sMAPE` reported only)
- **Prediction Interval Calibration**: Out-of-sample `q10`/`q90` computed strictly from prior folds `< k` and evaluated on fold `k` (folds 2–4; fold 1 skipped), lower bounds clipped at `0`.
- **Granularity & Target Transform**: Weekly SKU demand (`W-MON`), `log1p` target for tree models
- **Training Seed**: `42`
- **Dataset**: UCI Online Retail II (CC BY 4.0) — `1041670` cleaned rows
- **Outlier & Bulk Order Rule**: Flagged & capped single invoice lines `Quantity > 500` (`969` lines capped)
- **Leak-Free SKU Filter Rule**: Selected strictly on weeks `< 2011-08-22` (`>= 26` active weeks, `>= 52` span weeks, mean weekly qty `>= 5.0` -> `50` of `1732` eligible / `4633` candidates)
- **Feature Matrix Rows**: `4900` weekly SKU observations

## Overall Walk-Forward OOF Metrics & Out-of-Sample 80% Interval Coverage (Measured)

| Model | WAPE | Uncapped WAPE | MASE | MAE | RMSE | sMAPE (%) | OOS 80% Coverage (Folds 2–4) |
|---|---:|---:|---:|---:|---:|---:|---:|
| seasonal_naive | 0.5834 | 0.6089 | 1.0 | 219.8462 | 332.1218 | 60.0921 | 0.8 |
| random_forest | 0.4502 | 0.4908 | 0.7717 | 169.6642 | 261.4547 | 53.1023 | 0.7783 |
| xgboost **(served)** | 0.4476 | 0.4884 | 0.7673 | 168.6957 | 256.5442 | 52.3405 | 0.765 |

## Per-Fold Walk-Forward Metrics (4 Folds x 4 Weeks)

| Fold | Model | WAPE | Uncapped WAPE | MASE | MAE | RMSE | sMAPE (%) | OOS Coverage |
|---:|---|---:|---:|---:|---:|---:|---:|---:|
| 1 | seasonal_naive | 0.622 | 0.6362 | 1.0 | 211.15 | 327.7396 | 57.3296 | skipped (fold 1) |
| 1 | random_forest | 0.4615 | 0.4861 | 0.742 | 156.6643 | 239.3656 | 53.8959 | skipped (fold 1) |
| 1 | xgboost | 0.4586 | 0.4833 | 0.7373 | 155.6847 | 242.568 | 53.1611 | skipped (fold 1) |
| 2 | seasonal_naive | 0.5817 | 0.5994 | 1.0 | 211.22 | 308.0108 | 60.7546 | 0.805 |
| 2 | random_forest | 0.4377 | 0.4645 | 0.7525 | 158.9379 | 234.9646 | 52.0365 | 0.775 |
| 2 | xgboost | 0.4625 | 0.4881 | 0.7951 | 167.9353 | 238.6699 | 53.8129 | 0.705 |
| 3 | seasonal_naive | 0.5794 | 0.6389 | 1.0 | 220.955 | 332.6502 | 60.2745 | 0.8 |
| 3 | random_forest | 0.445 | 0.5235 | 0.7681 | 169.7054 | 259.5297 | 53.6986 | 0.795 |
| 3 | xgboost | 0.4457 | 0.5241 | 0.7692 | 169.9498 | 258.5078 | 50.8426 | 0.805 |
| 4 | seasonal_naive | 0.5573 | 0.5656 | 1.0 | 236.06 | 358.1611 | 62.0097 | 0.795 |
| 4 | random_forest | 0.4565 | 0.4845 | 0.8191 | 193.3492 | 305.8992 | 52.7783 | 0.765 |
| 4 | xgboost | 0.4278 | 0.4574 | 0.7677 | 181.213 | 283.9557 | 51.5454 | 0.785 |

## Production Artifact Residual Quantiles (OOF Folds 1–4)

| Model | q10 | q90 |
|---|---:|---:|
| seasonal_naive | -333.0 | 374.2 |
| random_forest | -159.3968 | 365.1768 |
| xgboost | -168.7368 | 347.2338 |

## Performance Across Sales Volumes (Not Covered Above)

The metrics above are measured on the 50 best-selling SKUs the model was trained on.
How the served forecast holds up for slow, medium, fast and intermittent SKUs, the
limits that remain, and how to rerun the stratified backtest are in
[demand_forecast_volume_strata.md](demand_forecast_volume_strata.md).

## Learned Calendar and Low-History Tenants

The calendar features were learned from one retailer. For a series with less than 26 weeks
of its own history their effect is shrunk toward zero; the method, before and after
numbers and remaining limits are in
[demand_forecast_calendar.md](demand_forecast_calendar.md).
