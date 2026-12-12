"""Chronological training and cost-threshold calibration for delivery delay classifier."""

import json
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sklearn.calibration import CalibratedClassifierCV, calibration_curve
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    average_precision_score,
    brier_score_loss,
    f1_score,
    precision_recall_curve,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from xgboost import XGBClassifier

ML_ROOT = Path(__file__).resolve().parent.parent
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from app.features_v2 import DELAY_FEATURE_COLUMNS
from app.registry import ModelRegistry
from scripts.generate_synthetic_datasets import (
    DATASET_LABEL,
    DEFAULT_SEED,
    generate_synthetic_shipments,
)
from scripts.model_cards import write_delivery_delay_model_card
from scripts.train_forecast import compute_psi_bins

__all__ = [
    "COST_FALSE_ALARM",
    "COST_MISSED_DELAY",
    "chronological_3way_split",
    "chronological_split",
    "compute_sampled_pr_curve",
    "decide_delivery_delay_promotion",
    "evaluate_classifier",
    "select_cost_optimal_threshold",
    "train_delivery_delay",
    "write_delivery_delay_model_card",
]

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


def train_delivery_delay(
    registry_dir: Path,
    card_path: Path,
    df: pd.DataFrame | None = None,
    promote: bool = True,
) -> dict[str, Any]:
    """Train logistic baseline and calibrated XGBoost delay classifiers and register winner."""
    data = df if df is not None else generate_synthetic_shipments(n=2400, seed=DEFAULT_SEED)
    train_df, val_df, test_df = chronological_3way_split(data, train_frac=0.55, val_frac=0.15)

    x_train = train_df[DELAY_FEATURE_COLUMNS].to_numpy(dtype=float)
    y_train = train_df["delayed"].to_numpy(dtype=int)
    x_val = val_df[DELAY_FEATURE_COLUMNS].to_numpy(dtype=float)
    y_val = val_df["delayed"].to_numpy(dtype=int)
    x_test = test_df[DELAY_FEATURE_COLUMNS].to_numpy(dtype=float)
    y_test = test_df["delayed"].to_numpy(dtype=int)

    logreg = Pipeline(
        [
            ("scaler", StandardScaler()),
            ("clf", LogisticRegression(max_iter=1000, random_state=DEFAULT_SEED)),
        ]
    )
    logreg.fit(x_train, y_train)
    logreg_thresh, logreg_val_cost = select_cost_optimal_threshold(
        y_val, logreg.predict_proba(x_val)[:, 1]
    )
    logreg_probs = logreg.predict_proba(x_test)[:, 1]

    xgb_base = XGBClassifier(
        n_estimators=180,
        max_depth=4,
        learning_rate=0.06,
        subsample=0.85,
        colsample_bytree=0.85,
        random_state=DEFAULT_SEED,
        eval_metric="logloss",
    )
    xgb_cal = CalibratedClassifierCV(estimator=xgb_base, method="sigmoid", cv=3)
    xgb_cal.fit(x_train, y_train)
    xgb_thresh, xgb_val_cost = select_cost_optimal_threshold(
        y_val, xgb_cal.predict_proba(x_val)[:, 1]
    )
    xgb_probs = xgb_cal.predict_proba(x_test)[:, 1]

    metrics = {
        "logistic_regression": evaluate_classifier(y_test, logreg_probs, threshold=logreg_thresh),
        "xgboost_calibrated": evaluate_classifier(y_test, xgb_probs, threshold=xgb_thresh),
    }
    decision = decide_delivery_delay_promotion(metrics)
    selected_name = decision["selected_algorithm"]
    selected_estimator = xgb_cal if selected_name == "xgboost_calibrated" else logreg
    chosen_threshold = metrics[selected_name]["operating_threshold"]

    feature_means = {col: float(train_df[col].mean()) for col in DELAY_FEATURE_COLUMNS}
    baseline_psi = {
        col: compute_psi_bins(train_df[col].to_numpy(dtype=float)) for col in DELAY_FEATURE_COLUMNS
    }
    split_summary: dict[str, Any] = {
        "train_rows": int(len(train_df)),
        "val_rows": int(len(val_df)),
        "test_rows": int(len(test_df)),
        "train_max_date": str(train_df["dispatch_date"].max().date()),
        "val_min_date": str(val_df["dispatch_date"].min().date()),
        "val_max_date": str(val_df["dispatch_date"].max().date()),
        "test_min_date": str(test_df["dispatch_date"].min().date()),
        "positive_rate_test": round(float(y_test.mean()), 4),
        "cost_ratio_missed_vs_false_alarm": COST_MISSED_DELAY,
        "val_cost_per_shipment": {
            "logistic_regression": logreg_val_cost,
            "xgboost_calibrated": xgb_val_cost,
        },
    }

    version = datetime.now(UTC).strftime("v%Y%m%d%H%M%S%f")
    artifact = {
        "estimator": selected_estimator,
        "feature_columns": DELAY_FEATURE_COLUMNS,
        "feature_means": feature_means,
        "operating_threshold": chosen_threshold,
        "cost_ratio_fn_to_fp": COST_MISSED_DELAY,
        "is_synthetic": True,
        "dataset_label": DATASET_LABEL,
    }
    selected_metrics_flat = {
        k: v for k, v in metrics[selected_name].items() if isinstance(v, int | float)
    }

    registry = ModelRegistry(registry_dir)
    registry.save_version(
        model_name="delivery_delay",
        version=version,
        artifact=artifact,
        metadata={
            "algorithm": selected_name,
            "is_baseline": decision["is_baseline"],
            "is_synthetic": True,
            "dataset_label": DATASET_LABEL,
            "seed": DEFAULT_SEED,
            "operating_threshold": chosen_threshold,
            "decision": decision,
            "split_summary": split_summary,
            "metrics": {
                name: {k: v for k, v in m.items() if isinstance(v, int | float)}
                for name, m in metrics.items()
            },
            "calibration_bins": metrics[selected_name]["calibration_bins"],
            "pr_curve": metrics[selected_name]["pr_curve"],
            "selected_metrics": selected_metrics_flat,
            "baseline_psi": baseline_psi,
        },
    )

    if promote:
        ptr = registry.get_pointer("delivery_delay")
        registry.promote_cas("delivery_delay", version, expected_cas_seq=ptr["cas_seq"])
        write_delivery_delay_model_card(card_path, version, decision, metrics, split_summary)

    return {
        "version": version,
        "algorithm": selected_name,
        "operating_threshold": chosen_threshold,
        "decision": decision,
        "metrics": {
            name: {k: v for k, v in m.items() if isinstance(v, int | float)}
            for name, m in metrics.items()
        },
        "pr_curve": metrics[selected_name]["pr_curve"],
        "calibration_bins": metrics[selected_name]["calibration_bins"],
        "split_summary": split_summary,
    }


if __name__ == "__main__":
    result = train_delivery_delay(
        ML_ROOT / "registry",
        ML_ROOT / "docs" / "model_cards" / "delivery_delay.md",
        promote=True,
    )
    print(json.dumps({"synthetic": True, "dataset_label": DATASET_LABEL, **result}, indent=2))
