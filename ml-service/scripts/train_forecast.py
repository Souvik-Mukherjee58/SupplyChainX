"""Walk-forward training and promotion script for weekly demand forecast model."""

import json
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import numpy as np

ML_ROOT = Path(__file__).resolve().parent.parent
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from app.data_validation import validate_retail_dataframe
from app.features import FEATURE_COLUMNS, build_forecast_features, build_weekly_panel
from app.registry import ModelRegistry
from scripts.forecast_io import load_excel_fast, write_model_card
from scripts.forecast_metrics import (
    MIN_FOLDS_WON,
    MIN_WAPE_IMPROVEMENT,
    compute_prediction_bounds,
    compute_psi_bins,
    compute_smape,
    compute_wape,
    evaluate_out_of_sample_coverage,
    evaluate_promotion_decision,
)
from scripts.forecast_walkforward import (
    RANDOM_SEED,
    build_model_factories,
    evaluate_models_walk_forward,
)

PRIMARY_METRIC = "wape"

__all__ = [
    "MIN_FOLDS_WON",
    "MIN_WAPE_IMPROVEMENT",
    "PRIMARY_METRIC",
    "RANDOM_SEED",
    "compute_prediction_bounds",
    "compute_psi_bins",
    "compute_smape",
    "compute_wape",
    "evaluate_models_walk_forward",
    "evaluate_out_of_sample_coverage",
    "evaluate_promotion_decision",
    "train_and_register",
]


def train_and_register(
    xlsx_path: Path,
    registry_dir: Path,
    card_path: Path,
    promote: bool = True,
) -> dict[str, Any]:
    """Validate Retail II data, evaluate walk-forward candidates, and register artifact."""
    raw_df = load_excel_fast(xlsx_path)
    cleaned_capped_df, validation_report = validate_retail_dataframe(raw_df, cap_bulk_orders=True)
    cleaned_uncapped_df, _ = validate_retail_dataframe(raw_df, cap_bulk_orders=False)

    panel_df, filter_report = build_weekly_panel(cleaned_capped_df, top_n_skus=50, holdout_weeks=16)
    selected_skus = sorted(panel_df["StockCode"].unique().tolist())
    uncapped_panel_df, _ = build_weekly_panel(cleaned_uncapped_df, selected_skus=selected_skus)

    feat_df = build_forecast_features(panel_df)
    uncapped_feat_df = build_forecast_features(uncapped_panel_df)

    eval_result = evaluate_models_walk_forward(feat_df, uncapped_feat_df=uncapped_feat_df)
    decision = evaluate_promotion_decision(
        eval_result["fold_metrics"],
        eval_result["mean_metrics"],
        baseline_key="seasonal_naive",
        min_folds_won=MIN_FOLDS_WON,
    )

    print(
        "Pre-declared primary metric: WAPE + MASE "
        "(secondary: uncapped_wape, MAE, RMSE; sMAPE reported only)"
    )
    print("Filter report (leak-free SKU selection):", json.dumps(filter_report, indent=2))
    print("Per-fold walk-forward metrics:")
    print(json.dumps(eval_result["fold_metrics"], indent=2))
    print("Mean walk-forward metrics & out-of-sample 80% interval coverage (folds 2-4):")
    print(json.dumps(eval_result["mean_metrics"], indent=2))
    print("Promotion decision:", json.dumps(decision, indent=2))

    selected_algo = decision["selected_algorithm"]
    spec = build_model_factories()[selected_algo]
    use_log = bool(spec["use_log_target"])

    x_full = feat_df[list(FEATURE_COLUMNS)].to_numpy(dtype=float)
    y_full = feat_df["Quantity"].to_numpy(dtype=float)
    y_fit = np.log1p(y_full) if use_log else y_full

    estimator = spec["factory"]()
    estimator.fit(x_full, y_fit)

    iv = eval_result["interval_stats"][selected_algo]
    baseline_psi = {
        col: compute_psi_bins(feat_df[col].to_numpy(dtype=float)) for col in FEATURE_COLUMNS
    }
    artifact = {
        "estimator": estimator,
        "feature_columns": list(FEATURE_COLUMNS),
        "feature_means": {col: float(feat_df[col].mean()) for col in FEATURE_COLUMNS},
        "use_log_target": use_log,
        "residual_q10": iv["q10"],
        "residual_q90": iv["q90"],
        "empirical_coverage_80": iv["empirical_coverage_80"],
        "default_sku_mean": float(y_full.mean()),
    }

    version = datetime.now(UTC).strftime("v%Y%m%d%H%M%S")
    registry = ModelRegistry(registry_dir)
    meta = registry.save_version(
        model_name="demand_forecast",
        version=version,
        artifact=artifact,
        metadata={
            "algorithm": selected_algo,
            "is_baseline": decision["is_baseline"],
            "promotion_decision": decision,
            "primary_metric": PRIMARY_METRIC,
            "seed": RANDOM_SEED,
            "granularity": "weekly",
            "dataset": "UCI Online Retail II (CC BY 4.0)",
            "validation_report": validation_report,
            "filter_report": filter_report,
            "fold_metrics": eval_result["fold_metrics"],
            "metrics": eval_result["mean_metrics"],
            "interval_stats": eval_result["interval_stats"],
            "selected_metrics": eval_result["mean_metrics"][selected_algo],
            "baseline_psi": baseline_psi,
        },
    )

    if promote:
        ptr = registry.get_pointer("demand_forecast")
        registry.promote_cas("demand_forecast", version, expected_cas_seq=ptr.get("cas_seq", 0))
        write_model_card(
            card_path,
            version,
            decision,
            eval_result,
            validation_report,
            filter_report,
            len(feat_df),
        )

    return {
        "version": version,
        "algorithm": selected_algo,
        "is_baseline": decision["is_baseline"],
        "decision": decision,
        "mean_metrics": eval_result["mean_metrics"],
        "interval_stats": eval_result["interval_stats"],
        "sha256": meta["sha256"],
    }


if __name__ == "__main__":
    raw_xlsx = ML_ROOT / "data" / "raw" / "online_retail_II.xlsx"
    reg_dir = ML_ROOT / "registry"
    model_card_path = ML_ROOT / "docs" / "model_cards" / "demand_forecast.md"
    result = train_and_register(raw_xlsx, reg_dir, model_card_path, promote=True)
    print("Registered and promoted demand_forecast:", json.dumps(result, indent=2))
