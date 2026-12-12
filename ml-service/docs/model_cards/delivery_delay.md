# Model Card: Delivery Delay Risk Classifier (`delivery_delay`)

- **Active Version**: `v20261212153000585469`
- **Served Model**: `xgboost_calibrated` (`is_baseline=False`)
- **Dataset Label**: **`synthetic`** (seeded deterministic generator, `seed=42`, strictly non-real synthetic shipment records)
- **Chronological 3-Way Split (Zero Threshold Leakage)**: Train `1320` rows (`<= 2024-07-17`) -> Validation `358` rows (`2024-07-18..2024-09-13`) -> Held-out Test `722` rows (`>= 2024-09-14`)
- **Operating Threshold Policy**: Chosen strictly on Validation split minimizing expected cost (`Missed Delay = 5x False Alarm`): `threshold=0.2` (val mean cost/shipment=`0.3939`)
- **Promotion Rule & Decision**: `xgboost_calibrated beat logistic_regression by +0.0222 ROC-AUC (Brier 0.1957 vs 0.2047)`

## Holdout Test Metrics at Cost-Optimal Operating Threshold

| Model | Threshold | Precision | Recall | F1 | ROC-AUC | PR-AUC | Brier Score |
|---|---:|---:|---:|---:|---:|---:|---:|
| logistic_regression | 0.2 | 0.5685 | 0.7956 | 0.6632 | 0.7626 | 0.7559 | 0.2047 |
| xgboost_calibrated **(served)** | 0.2 | 0.5884 | 0.827 | 0.6876 | 0.7848 | 0.7788 | 0.1957 |

## Calibration Reliability Curve (Served Model - 5 Quantile Bins)

| Mean Predicted Prob | Empirical Delayed Rate |
|---:|---:|
| 0.0955 | 0.1931 |
| 0.1643 | 0.2153 |
| 0.2639 | 0.3819 |
| 0.4301 | 0.5347 |
| 0.6749 | 0.8759 |

## Precision-Recall Curve Operating Points (Served Model - Held-Out Test)

| Threshold | Precision | Recall |
|---:|---:|---:|
| 0.0335 | 0.4404 | 1.0 |
| 0.1102 | 0.4766 | 0.9277 |
| 0.1543 | 0.5349 | 0.8679 |
| 0.2233 | 0.6053 | 0.7862 |
| 0.3043 | 0.6903 | 0.673 |
| 0.4367 | 0.8261 | 0.5377 |
| 0.5962 | 0.9038 | 0.2956 |
| 0.8966 | 1.0 | 0.0031 |
