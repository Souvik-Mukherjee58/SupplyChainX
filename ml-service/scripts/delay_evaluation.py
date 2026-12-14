"""Chronological splitting, cost threshold tuning, calibration, and delay promotion logic."""

from typing import Any

import numpy as np
import pandas as pd
from sklearn.calibration import calibration_curve
from sklearn.metrics import (
    average_precision_score,
    brier_score_loss,
    f1_score,
    precision_recall_curve,
    precision_score,
    recall_score,
    roc_auc_score,
)

COST_MISSED_DELAY = 5.0
COST_FALSE_ALARM = 1.0


def chronological_split(
    df: pd.DataFrame,
    train_frac: float = 0.70,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Split shipments chronologically into train and holdout sets."""
    ordered = df.sort_values("dispatch_date").reset_index(drop=True)
    split_idx = int(len(ordered) * train_frac)
    cutoff_date = ordered.loc[split_idx, "dispatch_date"]
    train_df = ordered[ordered["dispatch_date"] < cutoff_date].copy()
    test_df = ordered[ordered["dispatch_date"] >= cutoff_date].copy()
    if len(train_df) == 0 or len(test_df) == 0:
        train_df = ordered.iloc[:split_idx].copy()
        test_df = ordered.iloc[split_idx:].copy()
    return train_df, test_df


def chronological_3way_split(
    df: pd.DataFrame,
    train_frac: float = 0.55,
    val_frac: float = 0.15,
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Split shipments strictly by date into train, validation, and test sets."""
    ordered = df.sort_values("dispatch_date").reset_index(drop=True)
    train_end_idx = int(len(ordered) * train_frac)
    val_end_idx = int(len(ordered) * (train_frac + val_frac))
    val_cutoff = ordered.loc[train_end_idx, "dispatch_date"]
    test_cutoff = ordered.loc[val_end_idx, "dispatch_date"]

    train_df = ordered[ordered["dispatch_date"] < val_cutoff].copy()
    val_df = ordered[
        (ordered["dispatch_date"] >= val_cutoff) & (ordered["dispatch_date"] < test_cutoff)
    ].copy()
    test_df = ordered[ordered["dispatch_date"] >= test_cutoff].copy()
    if len(train_df) == 0 or len(val_df) == 0 or len(test_df) == 0:
        train_df = ordered.iloc[:train_end_idx].copy()
        val_df = ordered.iloc[train_end_idx:val_end_idx].copy()
        test_df = ordered.iloc[val_end_idx:].copy()
    return train_df, val_df, test_df


def select_cost_optimal_threshold(
    y_val: np.ndarray,
    val_probs: np.ndarray,
    fn_cost: float = COST_MISSED_DELAY,
    fp_cost: float = COST_FALSE_ALARM,
) -> tuple[float, float]:
    """Choose classification probability threshold minimizing asymmetric delay cost."""
    candidates = [round(float(t), 2) for t in np.arange(0.10, 0.86, 0.05)]
    best_thresh = 0.5
    best_cost = float("inf")
    best_f1 = -1.0
    for thresh in candidates:
        y_pred = (val_probs >= thresh).astype(int)
        fn = float(((y_val == 1) & (y_pred == 0)).sum())
        fp = float(((y_val == 0) & (y_pred == 1)).sum())
        total_cost = fn_cost * fn + fp_cost * fp
        f1 = float(f1_score(y_val, y_pred, zero_division=0))
        if total_cost < best_cost or (total_cost == best_cost and f1 > best_f1):
            best_cost = total_cost
            best_thresh = thresh
            best_f1 = f1
    return best_thresh, round(best_cost / max(1, len(y_val)), 4)


def compute_sampled_pr_curve(
    y_true: np.ndarray,
    y_prob: np.ndarray,
    points: int = 8,
) -> list[dict[str, float]]:
    """Sample evenly spaced operating points along the precision-recall curve."""
    precisions, recalls, thresholds = precision_recall_curve(y_true, y_prob)
    n = len(thresholds)
    if n == 0:
        return []
    indices = np.unique(np.linspace(0, n - 1, min(points, n), dtype=int))
    return [
        {
            "threshold": round(float(thresholds[idx]), 4),
            "precision": round(float(precisions[idx]), 4),
            "recall": round(float(recalls[idx]), 4),
        }
        for idx in indices
    ]


def evaluate_classifier(
    y_true: np.ndarray,
    y_prob: np.ndarray,
    threshold: float = 0.5,
) -> dict[str, Any]:
    """Compute held-out binary classification, calibration, and PR curve metrics."""
    y_pred = (y_prob >= threshold).astype(int)
    frac_pos, mean_pred = calibration_curve(y_true, y_prob, n_bins=5, strategy="quantile")
    return {
        "operating_threshold": round(float(threshold), 2),
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 4),
        "f1": round(float(f1_score(y_true, y_pred, zero_division=0)), 4),
        "roc_auc": round(float(roc_auc_score(y_true, y_prob)), 4),
        "pr_auc": round(float(average_precision_score(y_true, y_prob)), 4),
        "brier_score": round(float(brier_score_loss(y_true, y_prob)), 4),
        "calibration_bins": [
            {
                "mean_predicted": round(float(mp), 4),
                "empirical_positive_rate": round(float(fp), 4),
            }
            for mp, fp in zip(mean_pred, frac_pos, strict=True)
        ],
        "pr_curve": compute_sampled_pr_curve(y_true, y_prob),
    }


def decide_delivery_delay_promotion(metrics_by_model: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Promote calibrated XGBoost only when beating logistic baseline by >= 0.02 ROC-AUC."""
    base = metrics_by_model["logistic_regression"]
    cand = metrics_by_model["xgboost_calibrated"]
    auc_gain = cand["roc_auc"] - base["roc_auc"]
    brier_ok = cand["brier_score"] <= base["brier_score"] + 0.005

    if auc_gain >= 0.02 and brier_ok:
        return {
            "selected_algorithm": "xgboost_calibrated",
            "is_baseline": False,
            "reason": (
                f"xgboost_calibrated beat logistic_regression by +{auc_gain:.4f} ROC-AUC "
                f"(Brier {cand['brier_score']:.4f} vs {base['brier_score']:.4f})"
            ),
        }
    return {
        "selected_algorithm": "logistic_regression",
        "is_baseline": True,
        "reason": (
            f"Served logistic_regression baseline (AUC diff {auc_gain:+.4f}, "
            f"Brier {cand['brier_score']:.4f} vs {base['brier_score']:.4f})"
        ),
    }
