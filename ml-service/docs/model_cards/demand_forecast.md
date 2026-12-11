# Model Card: Demand Forecast (`demand_forecast`)

- **Active Version**: `v20261211181424`
- **Selected Algorithm**: `xgboost`
- **Task**: Daily SKU demand quantity regression (1 to 60 day autoregressive horizon)
- **Training Seed**: `42`
- **Dataset**: UCI Online Retail II (CC BY 4.0) — cleaned & aggregated to top-50 SKUs daily panel
- **Cleaned Transactions**: `1041670` rows (`4916` unique SKUs, 2009-12-01T07:45:00 to 2011-12-09T12:50:00)
- **Feature Matrix Rows**: `35550` daily SKU observations
- **Validation Method**: Expanding-window Walk-Forward CV (4 folds x 14 days, strictly causal `shift(1)` features)

## Walk-Forward Validation Metrics (Measured)

| Model | MAE | RMSE | sMAPE (%) |
|---|---:|---:|---:|
| seasonal_naive | 106.4554 | 1551.1833 | 86.49 |
| random_forest | 96.4768 | 1542.9024 | 87.2502 |
| xgboost **(selected)** | 98.0515 | 1542.7455 | 108.1143 |

## Limitations & Ethical Use
- Trained on historical UK retail wholesale transactions (2009–2011); cold-start SKUs without 28 days of history fall back to observed mean padding.
- Predictions include empirical 80% (`q10`/`q90`) intervals scaled by `sqrt(horizon_step)`.
- Zero generative AI; deterministic tabular features and tree ensembles only.
