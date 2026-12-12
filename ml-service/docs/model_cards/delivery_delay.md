# Model Card: Delivery Delay Risk Classifier (`delivery_delay`)

- **Active Version**: `v20261211200107`
- **Served Model**: `xgboost_calibrated` (`is_baseline=False`)
- **Dataset Label**: **`synthetic`** (seeded deterministic generator, `seed=42`, strictly non-real synthetic shipment records)
- **Time-Based Split**: Train `1678` rows (`<= 2024-09-13`) -> Test `722` rows (`>= 2024-09-14`)
- **Promotion Rule & Decision**: `xgboost_calibrated beat logistic_regression by +0.0268 ROC-AUC (Brier 0.1964 vs 0.2067)`

## Holdout Test Metrics (Chronological Split)

| Model | Precision | Recall | F1 | ROC-AUC | Brier Score (Calibration) |
|---|---:|---:|---:|---:|---:|
| logistic_regression | 0.8385 | 0.4245 | 0.5637 | 0.7603 | 0.2067 |
| xgboost_calibrated **(served)** | 0.8363 | 0.4497 | 0.5849 | 0.7871 | 0.1964 |

## Calibration Reliability Curve (Served Model - 5 Quantile Bins)

| Mean Predicted Prob | Empirical Delayed Rate |
|---:|---:|
| 0.0793 | 0.1862 |
| 0.1469 | 0.2292 |
| 0.2487 | 0.3542 |
| 0.4285 | 0.5694 |
| 0.6847 | 0.8621 |
