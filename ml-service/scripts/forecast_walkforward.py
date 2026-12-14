"""Walk-forward model factories and out-of-sample evaluation helpers."""

from typing import Any

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error, root_mean_squared_error
from xgboost import XGBRegressor

from app.features import FEATURE_COLUMNS, generate_walk_forward_splits
from app.models.seasonal_naive import SeasonalNaiveRegressor
from scripts.forecast_metrics import (
    compute_smape,
    compute_wape,
    evaluate_out_of_sample_coverage,
)

RANDOM_SEED = 42


def build_model_factories() -> dict[str, dict[str, Any]]:
    """Build baseline and tree regressor factory definitions with target scaling metadata."""
    return {
        "seasonal_naive": {
            "use_log_target": False,
            "factory": lambda: SeasonalNaiveRegressor(
                lag_col_index=int(FEATURE_COLUMNS.get_loc("lag_4w"))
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
    x_all = feat_df[list(FEATURE_COLUMNS)].to_numpy(dtype=float)
    y_all = feat_df["Quantity"].to_numpy(dtype=float)
    y_uncapped_all = (
        uncapped_feat_df["Quantity"].to_numpy(dtype=float)
        if uncapped_feat_df is not None
        else y_all
    )

    factories = build_model_factories()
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
