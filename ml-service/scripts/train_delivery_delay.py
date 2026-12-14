"""Training and registry promotion for calibrated delivery delay classifier."""

import json
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pandas as pd
from sklearn.calibration import CalibratedClassifierCV
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from xgboost import XGBClassifier

ML_ROOT = Path(__file__).resolve().parent.parent
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from app.features_v2 import DELAY_FEATURE_COLUMNS
from app.registry import ModelRegistry
from scripts.delay_evaluation import (
    COST_FALSE_ALARM,
    COST_MISSED_DELAY,
    chronological_3way_split,
    chronological_split,
    compute_sampled_pr_curve,
    decide_delivery_delay_promotion,
    evaluate_classifier,
    select_cost_optimal_threshold,
)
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


def train_delivery_delay(
    registry_dir: Path,
    card_path: Path,
    df: pd.DataFrame | None = None,
    promote: bool = True,
) -> dict[str, Any]:
    """Train logistic baseline and calibrated XGBoost delay classifiers and register winner."""
    data = df if df is not None else generate_synthetic_shipments(n=2400, seed=DEFAULT_SEED)
    train_df, val_df, test_df = chronological_3way_split(data, train_frac=0.55, val_frac=0.15)

    x_train = train_df[list(DELAY_FEATURE_COLUMNS)].to_numpy(dtype=float)
    y_train = train_df["delayed"].to_numpy(dtype=int)
    x_val = val_df[list(DELAY_FEATURE_COLUMNS)].to_numpy(dtype=float)
    y_val = val_df["delayed"].to_numpy(dtype=int)
    x_test = test_df[list(DELAY_FEATURE_COLUMNS)].to_numpy(dtype=float)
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
        "feature_columns": list(DELAY_FEATURE_COLUMNS),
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
