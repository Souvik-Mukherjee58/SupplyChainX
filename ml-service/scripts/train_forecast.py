"""Walk-forward training and promotion script for weekly demand forecast model."""

import json
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error, root_mean_squared_error
from xgboost import XGBRegressor

ML_ROOT = Path(__file__).resolve().parent.parent
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from app.data_validation import validate_retail_dataframe
from app.features import (
    FEATURE_COLUMNS,
    build_forecast_features,
    build_weekly_panel,
    generate_walk_forward_splits,
)
from app.models.seasonal_naive import SeasonalNaiveRegressor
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

RANDOM_SEED = 42
PRIMARY_METRIC = "wape"


def _build_model_factories() -> dict[str, dict[str, Any]]:
    return {
        "seasonal_naive": {
            "use_log_target": False,
            "factory": lambda: SeasonalNaiveRegressor(
                lag_col_index=FEATURE_COLUMNS.index("lag_4w")
            ),
        },
        "random_forest": {
            "use_log_target": True,
            "factory": lambda: RandomForestRegressor(
                n_estimators=150,
                max_depth=10,
                min_samples_leaf=3,
                random_state=RANDOM_SEED,
                n_jobs=-1,
            ),
        },
        "xgboost": {
            "use_log_target": True,
            "factory": lambda: XGBRegressor(
                n_estimators=180,
                max_depth=5,
                learning_rate=0.05,
                subsample=0.85,
                colsample_bytree=0.85,
                random_state=RANDOM_SEED,
                n_jobs=-1,
            ),
        },
    }


def _evaluate_fold_predictions(
    fold_idx: int,
    fold_raw_preds: dict[str, np.ndarray],
    y_test: np.ndarray,
    y_test_uncapped: np.ndarray,
    prior_residuals: dict[str, list[np.ndarray]],
    oos_coverages: dict[str, list[float]],
) -> dict[str, dict[str, float | None]]:
    baseline_mae_fold = max(
        1e-8, float(mean_absolute_error(y_test, fold_raw_preds["seasonal_naive"]))
    )
    fold_entry: dict[str, dict[str, float | None]] = {}
    for name, preds in fold_raw_preds.items():
        prior_arr = np.concatenate(prior_residuals[name]) if prior_residuals[name] else np.array([])
        oos_iv = evaluate_out_of_sample_coverage(y_test, preds, prior_arr)
        if oos_iv is not None:
            oos_coverages[name].append(oos_iv["coverage_80"])

        prior_residuals[name].append(y_test - preds)
        mae_val = float(mean_absolute_error(y_test, preds))
        fold_entry[name] = {
            "fold": fold_idx,
            "wape": round(compute_wape(y_test, preds), 4),
            "uncapped_wape": round(compute_wape(y_test_uncapped, preds), 4),
            "mase": round(mae_val / baseline_mae_fold, 4),
            "mae": round(mae_val, 4),
            "rmse": round(float(root_mean_squared_error(y_test, preds)), 4),
            "smape": round(compute_smape(y_test, preds), 4),
            "oos_coverage_80": oos_iv["coverage_80"] if oos_iv is not None else None,
        }
    return fold_entry


def _summarize_oof_metrics(
    model_names: list[str],
    oof_preds: dict[str, list[np.ndarray]],
    oof_targets: list[np.ndarray],
    oof_uncapped_targets: list[np.ndarray],
    oos_coverages: dict[str, list[float]],
) -> tuple[dict[str, dict[str, float]], dict[str, dict[str, float]]]:
    y_concat = np.concatenate(oof_targets)
    y_uncapped_concat = np.concatenate(oof_uncapped_targets)
    baseline_mae_oof = max(
        1e-8, float(mean_absolute_error(y_concat, np.concatenate(oof_preds["seasonal_naive"])))
    )

    mean_metrics: dict[str, dict[str, float]] = {}
    interval_stats: dict[str, dict[str, float]] = {}

    for name in model_names:
        p_concat = np.concatenate(oof_preds[name])
        mae_val = float(mean_absolute_error(y_concat, p_concat))
        all_residuals = y_concat - p_concat
        mean_oos_cov = round(float(np.mean(oos_coverages[name])), 4) if oos_coverages[name] else 0.0

        interval_stats[name] = {
            "q10": round(float(np.quantile(all_residuals, 0.10)), 4),
            "q90": round(float(np.quantile(all_residuals, 0.90)), 4),
            "empirical_coverage_80": mean_oos_cov,
        }
        mean_metrics[name] = {
            "wape": round(compute_wape(y_concat, p_concat), 4),
            "uncapped_wape": round(compute_wape(y_uncapped_concat, p_concat), 4),
            "mase": round(mae_val / baseline_mae_oof, 4),
            "mae": round(mae_val, 4),
            "rmse": round(float(root_mean_squared_error(y_concat, p_concat)), 4),
            "smape": round(compute_smape(y_concat, p_concat), 4),
            "empirical_coverage_80": mean_oos_cov,
        }
    return mean_metrics, interval_stats


def evaluate_models_walk_forward(
    feat_df: pd.DataFrame,
    uncapped_feat_df: pd.DataFrame | None = None,
) -> dict[str, Any]:
    """Run 4-fold expanding walk-forward evaluation across baseline and tree models."""
    splits = generate_walk_forward_splits(feat_df, n_splits=4, test_weeks=4, min_train_weeks=24)
    x_all = feat_df[FEATURE_COLUMNS].to_numpy(dtype=float)
    y_all = feat_df["Quantity"].to_numpy(dtype=float)
    y_uncapped_all = (
        uncapped_feat_df["Quantity"].to_numpy(dtype=float)
        if uncapped_feat_df is not None
        else y_all
    )

    factories = _build_model_factories()
    fold_metrics: list[dict[str, dict[str, float | None]]] = []
    oof_preds: dict[str, list[np.ndarray]] = {name: [] for name in factories}
    oof_targets: list[np.ndarray] = []
    oof_uncapped_targets: list[np.ndarray] = []
    prior_residuals: dict[str, list[np.ndarray]] = {name: [] for name in factories}
    oos_coverages: dict[str, list[float]] = {name: [] for name in factories}

    for fold_idx, (train_idx, test_idx) in enumerate(splits, start=1):
        x_train, y_train = x_all[train_idx], y_all[train_idx]
        x_test, y_test = x_all[test_idx], y_all[test_idx]
        y_test_uncapped = y_uncapped_all[test_idx]

        oof_targets.append(y_test)
        oof_uncapped_targets.append(y_test_uncapped)

        fold_raw_preds: dict[str, np.ndarray] = {}
        for name, spec in factories.items():
            model = spec["factory"]()
            y_fit = np.log1p(y_train) if spec["use_log_target"] else y_train
            model.fit(x_train, y_fit)
            raw_out = model.predict(x_test)
            preds = np.maximum(0.0, np.expm1(raw_out) if spec["use_log_target"] else raw_out)
            fold_raw_preds[name] = preds
            oof_preds[name].append(preds)

        fold_metrics.append(
            _evaluate_fold_predictions(
                fold_idx, fold_raw_preds, y_test, y_test_uncapped, prior_residuals, oos_coverages
            )
        )

    mean_metrics, interval_stats = _summarize_oof_metrics(
        list(factories), oof_preds, oof_targets, oof_uncapped_targets, oos_coverages
    )
    return {
        "fold_metrics": fold_metrics,
        "mean_metrics": mean_metrics,
        "interval_stats": interval_stats,
    }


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
    spec = _build_model_factories()[selected_algo]
    use_log = bool(spec["use_log_target"])

    x_full = feat_df[FEATURE_COLUMNS].to_numpy(dtype=float)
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
        "feature_columns": FEATURE_COLUMNS,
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
