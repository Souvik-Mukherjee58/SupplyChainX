# Model Card: Inventory Movement Anomaly Detector (`inventory_anomaly`)

- **Active Version**: `v20261212121806272765`
- **Served Model**: `robust_zscore` (`is_baseline=True`)
- **Dataset Label**: **`synthetic`** (seeded movement generator + injected synthetic anomalies, `seed=42`)
- **Chronological 3-Way Split (Zero Test Threshold Leakage)**: Train `1000` rows -> Validation (threshold tuning) `400` rows (`22` anomalies) -> Held-out Test `600` rows (`42` anomalies)
- **Validation-Tuned Parameters**: robust_zscore `threshold=4.0`, isolation_forest `contamination=0.04`
- **Promotion Rule & Decision**: `Served robust_zscore baseline (precision=1.0, F1=1.0) over isolation_forest (precision=0.9545, F1=0.9767)`

## Held-Out Test Split Metrics (Synthetic Injected Anomalies)

| Model | Precision | Recall | F1 | PR-AUC | Flagged / True Anomalies |
|---|---:|---:|---:|---:|---:|
| robust_zscore **(served)** | 1.0 | 1.0 | 1.0 | 1.0 | 42 / 42 |
| isolation_forest | 0.9545 | 1.0 | 0.9767 | 1.0 | 44 / 42 |
