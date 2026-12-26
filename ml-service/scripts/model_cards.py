"""Markdown model card generators for forecast, delivery delay, and inventory anomaly."""

from pathlib import Path
from typing import Any

from app.data_validation import BULK_ORDER_CAP
from app.features import MIN_ACTIVE_WEEKS, MIN_MEAN_WEEKLY_QTY, MIN_SPAN_WEEKS

RANDOM_SEED = 42
COST_MISSED_DELAY = 5.0
DATASET_LABEL = "synthetic"


def write_model_card(
    card_path: Path,
    version: str,
    decision: dict[str, Any],
    eval_result: dict[str, Any],
    validation_report: dict[str, Any],
    filter_report: dict[str, Any],
    row_count: int,
) -> None:
    """Write the weekly demand forecast markdown model card."""
    card_path.parent.mkdir(parents=True, exist_ok=True)
    selected = decision["selected_algorithm"]
    mean_metrics = eval_result["mean_metrics"]
    fold_metrics = eval_result["fold_metrics"]
    interval_stats = eval_result["interval_stats"]

    lines = [
        "# Model Card: Weekly Demand Forecast (`demand_forecast`)",
        "",
        f"- **Active Version**: `{version}`",
        f"- **Served Model**: `{selected}` (`is_baseline={decision['is_baseline']}`)",
        f"- **Promotion Decision**: {decision['reason']}",
        "- **Primary Metric (Pre-declared)**: `WAPE` + `MASE` vs `seasonal_naive` "
        "(`>= 5%` WAPE improvement and `>= 3/4` folds won required for ML promotion)",
        "- **Secondary Metrics**: `uncapped_wape` (evaluated against uncapped actuals), "
        "`MAE`, `RMSE` (`sMAPE` reported only)",
        "- **Prediction Interval Calibration**: Out-of-sample `q10`/`q90` computed strictly "
        "from prior folds `< k` and evaluated on fold `k` (folds 2–4; fold 1 skipped), "
        "lower bounds clipped at `0`.",
        "- **Granularity & Target Transform**: Weekly SKU demand (`W-MON`), "
        "`log1p` target for tree models",
        f"- **Training Seed**: `{RANDOM_SEED}`",
        f"- **Dataset**: UCI Online Retail II (CC BY 4.0) — "
        f"`{validation_report['cleaned_rows']}` cleaned rows",
        f"- **Outlier & Bulk Order Rule**: Flagged & capped single invoice lines "
        f"`Quantity > {BULK_ORDER_CAP}` (`{validation_report['bulk_orders_capped']}` lines capped)",
        f"- **Leak-Free SKU Filter Rule**: Selected strictly on weeks "
        f"`< {filter_report.get('selection_cutoff_week')}` (`>= {MIN_ACTIVE_WEEKS}` active weeks, "
        f"`>= {MIN_SPAN_WEEKS}` span weeks, mean weekly qty `>= {MIN_MEAN_WEEKLY_QTY}` -> "
        f"`{filter_report['selected_skus']}` of `{filter_report['eligible_skus']}` eligible / "
        f"`{filter_report['candidate_skus']}` candidates)",
        f"- **Feature Matrix Rows**: `{row_count}` weekly SKU observations",
        "",
        "## Overall Walk-Forward OOF Metrics & Out-of-Sample 80% Interval Coverage (Measured)",
        "",
        "| Model | WAPE | Uncapped WAPE | MASE | MAE | RMSE | sMAPE (%) | "
        "OOS 80% Coverage (Folds 2–4) |",
        "|---|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for name, metric in mean_metrics.items():
        tag = " **(served)**" if name == selected else ""
        lines.append(
            f"| {name}{tag} | {metric['wape']} | {metric['uncapped_wape']} | "
            f"{metric['mase']} | {metric['mae']} | {metric['rmse']} | "
            f"{metric['smape']} | {metric['empirical_coverage_80']} |"
        )

    lines.extend(["", "## Per-Fold Walk-Forward Metrics (4 Folds x 4 Weeks)", ""])
    lines.append(
        "| Fold | Model | WAPE | Uncapped WAPE | MASE | MAE | RMSE | sMAPE (%) | OOS Coverage |"
    )
    lines.append("|---:|---|---:|---:|---:|---:|---:|---:|---:|")
    for fold_entry in fold_metrics:
        for name, metric in fold_entry.items():
            cov = metric["oos_coverage_80"]
            cov_str = "skipped (fold 1)" if cov is None else str(cov)
            lines.append(
                f"| {metric['fold']} | {name} | {metric['wape']} | {metric['uncapped_wape']} | "
                f"{metric['mase']} | {metric['mae']} | {metric['rmse']} | "
                f"{metric['smape']} | {cov_str} |"
            )

    lines.extend(
        [
            "",
            "## Production Artifact Residual Quantiles (OOF Folds 1–4)",
            "",
            "| Model | q10 | q90 |",
            "|---|---:|---:|",
        ]
    )
    for name, iv in interval_stats.items():
        lines.append(f"| {name} | {iv['q10']} | {iv['q90']} |")
    lines.extend(VOLUME_STRATA_SECTION)

    card_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


# Kept in every regenerated card: the walk-forward metrics above cover only the 50 best sellers.
VOLUME_STRATA_SECTION: list[str] = [
    "",
    "## Performance Across Sales Volumes (Not Covered Above)",
    "",
    "The metrics above are measured on the 50 best-selling SKUs the model was trained on.",
    "How the served forecast holds up for slow, medium, fast and intermittent SKUs, the",
    "limits that remain, and how to rerun the stratified backtest are in",
    "[demand_forecast_volume_strata.md](demand_forecast_volume_strata.md).",
    "",
    "## Learned Calendar and Low-History Tenants",
    "",
    "The calendar features were learned from one retailer. For a series with less than 26 weeks",
    "of its own history their effect is shrunk toward zero; the method, before and after",
    "numbers and remaining limits are in",
    "[demand_forecast_calendar.md](demand_forecast_calendar.md).",
]


def write_delivery_delay_model_card(
    card_path: Path,
    version: str,
    decision: dict[str, Any],
    metrics: dict[str, Any],
    split_summary: dict[str, Any],
) -> None:
    """Write the delivery delay classifier markdown model card."""
    selected = decision["selected_algorithm"]
    lines = [
        "# Model Card: Delivery Delay Risk Classifier (`delivery_delay`)",
        "",
        f"- **Active Version**: `{version}`",
        f"- **Served Model**: `{selected}` (`is_baseline={decision['is_baseline']}`)",
        f"- **Dataset Label**: **`{DATASET_LABEL}`** (seeded deterministic generator, "
        f"`seed={RANDOM_SEED}`, strictly non-real synthetic shipment records)",
        (
            f"- **Chronological 3-Way Split (Zero Threshold Leakage)**: "
            f"Train `{split_summary['train_rows']}` rows (`<= {split_summary['train_max_date']}`) "
            f"-> Validation `{split_summary['val_rows']}` rows "
            f"(`{split_summary['val_min_date']}..{split_summary['val_max_date']}`) -> "
            f"Held-out Test `{split_summary['test_rows']}` rows "
            f"(`>= {split_summary['test_min_date']}`)"
        ),
        (
            "- **Operating Threshold Policy**: Chosen strictly on Validation split minimizing "
            f"expected cost (`Missed Delay = {COST_MISSED_DELAY:g}x False Alarm`): "
            f"`threshold={metrics[selected]['operating_threshold']}` "
            f"(val mean cost/shipment=`{split_summary['val_cost_per_shipment'][selected]}`)"
        ),
        f"- **Promotion Rule & Decision**: `{decision['reason']}`",
        "",
        "## Holdout Test Metrics at Cost-Optimal Operating Threshold",
        "",
        "| Model | Threshold | Precision | Recall | F1 | ROC-AUC | PR-AUC | Brier Score |",
        "|---|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for name in ["logistic_regression", "xgboost_calibrated"]:
        metric = metrics[name]
        tag = " **(served)**" if name == selected else ""
        lines.append(
            f"| {name}{tag} | {metric['operating_threshold']} | {metric['precision']} | "
            f"{metric['recall']} | {metric['f1']} | {metric['roc_auc']} | "
            f"{metric['pr_auc']} | {metric['brier_score']} |"
        )

    lines.extend(
        [
            "",
            "## Calibration Reliability Curve (Served Model - 5 Quantile Bins)",
            "",
            "| Mean Predicted Prob | Empirical Delayed Rate |",
            "|---:|---:|",
        ]
    )
    for bucket in metrics[selected]["calibration_bins"]:
        lines.append(f"| {bucket['mean_predicted']} | {bucket['empirical_positive_rate']} |")

    lines.extend(
        [
            "",
            "## Precision-Recall Curve Operating Points (Served Model - Held-Out Test)",
            "",
            "| Threshold | Precision | Recall |",
            "|---:|---:|---:|",
        ]
    )
    for pt in metrics[selected]["pr_curve"]:
        lines.append(f"| {pt['threshold']} | {pt['precision']} | {pt['recall']} |")

    card_path.parent.mkdir(parents=True, exist_ok=True)
    card_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def write_anomaly_model_card(
    card_path: Path,
    version: str,
    decision: dict[str, Any],
    metrics: dict[str, Any],
    split_summary: dict[str, Any],
) -> None:
    """Write the inventory anomaly detector markdown model card."""
    selected = decision["selected_algorithm"]
    lines = [
        "# Model Card: Inventory Movement Anomaly Detector (`inventory_anomaly`)",
        "",
        f"- **Active Version**: `{version}`",
        f"- **Served Model**: `{selected}` (`is_baseline={decision['is_baseline']}`)",
        f"- **Dataset Label**: **`{DATASET_LABEL}`** (seeded movement generator + injected "
        f"synthetic anomalies, `seed={RANDOM_SEED}`)",
        (
            f"- **Chronological 3-Way Split (Zero Test Threshold Leakage)**: "
            f"Train `{split_summary['train_rows']}` rows -> Validation (threshold tuning) "
            f"`{split_summary['val_rows']}` rows (`{split_summary['val_anomalies']}` anomalies) "
            f"-> Held-out Test `{split_summary['test_rows']}` rows "
            f"(`{split_summary['test_anomalies']}` anomalies)"
        ),
        (
            "- **Validation-Tuned Parameters**: robust_zscore "
            f"`threshold={split_summary['chosen_zscore_threshold']}`, "
            f"isolation_forest `contamination={split_summary['chosen_isoforest_contamination']}`"
        ),
        f"- **Promotion Rule & Decision**: `{decision['reason']}`",
        "",
        "## Held-Out Test Split Metrics (Synthetic Injected Anomalies)",
        "",
        "| Model | Precision | Recall | F1 | PR-AUC | Flagged / True Anomalies |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for name in ["robust_zscore", "isolation_forest"]:
        metric = metrics[name]
        tag = " **(served)**" if name == selected else ""
        lines.append(
            f"| {name}{tag} | {metric['precision']} | {metric['recall']} | {metric['f1']} | "
            f"{metric['pr_auc']} | {metric['flagged_count']} / {metric['true_anomalies']} |"
        )

    lines.extend(
        [
            "",
            "## Synthetic Generator Difficulty & Design",
            "- Subtle injected anomalies (`1.4x–3.0x` normal volume, slow multi-step shrinkage "
            "drift, billing cost creep `1.15x–2.25x`, off-hours adjustments).",
            "- Normal non-anomalous seasonal/promotional spikes (`1.7x–2.8x` mean during "
            "daytime business hours `09:00–17:00`, `unit_cost_ratio ~ 1.0`) "
            "labelled normal (`is_anomaly=0`).",
            "- **Synthetic Label Noise**: `~2%` label noise in evaluation span mirroring "
            "warehouse audit mislabels.",
        ]
    )

    card_path.parent.mkdir(parents=True, exist_ok=True)
    card_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
