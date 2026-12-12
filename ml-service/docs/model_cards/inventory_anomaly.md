# Model Card: Inventory Movement Anomaly Detector (`inventory_anomaly`)

- **Active Version**: `v20261212152843248738`
- **Served Model**: `isolation_forest` (`is_baseline=False`)
- **Dataset Label**: **`synthetic`** (seeded movement generator + injected synthetic anomalies, `seed=42`)
- **Chronological 3-Way Split (Zero Test Threshold Leakage)**: Train `1000` rows -> Validation (threshold tuning) `400` rows (`43` anomalies) -> Held-out Test `600` rows (`52` anomalies)
- **Validation-Tuned Parameters**: robust_zscore `threshold=4.5`, isolation_forest `contamination=0.04`
- **Promotion Rule & Decision**: `isolation_forest achieved precision=0.8049 (recall=0.6346, F1=0.7097) vs robust_zscore precision=0.6129 (recall=0.7308, F1=0.6667)`

## Held-Out Test Split Metrics (Synthetic Injected Anomalies)

| Model | Precision | Recall | F1 | PR-AUC | Flagged / True Anomalies |
|---|---:|---:|---:|---:|---:|
| robust_zscore | 0.6129 | 0.7308 | 0.6667 | 0.7262 | 62 / 52 |
| isolation_forest **(served)** | 0.8049 | 0.6346 | 0.7097 | 0.8288 | 41 / 52 |

## Synthetic Generator Difficulty & Design
- Subtle injected anomalies (`1.4x–3.0x` normal volume, slow multi-step shrinkage drift, billing cost creep `1.15x–2.25x`, off-hours adjustments).
- Normal non-anomalous seasonal/promotional spikes (`1.7x–2.8x` mean during daytime business hours `09:00–17:00`, `unit_cost_ratio ~ 1.0`) labelled normal (`is_anomaly=0`).
- Symmetric `~2%` label noise in evaluation span reflecting warehouse audit mislabels.
