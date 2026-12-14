"""Chronological training and validation threshold tuning for inventory anomaly detector."""

import json
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pandas as pd

ML_ROOT = Path(__file__).resolve().parent.parent
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from app.features_v2 import ANOMALY_FEATURE_COLUMNS
from app.registry import ModelRegistry
from scripts.anomaly_selection import (
    evaluate_anomaly_detector,
    select_best_isoforest_contamination,
    select_best_zscore_threshold,
)
from scripts.generate_synthetic_datasets import (
    DATASET_LABEL,
    DEFAULT_SEED,
    generate_synthetic_stock_movements,
)
from scripts.model_cards import write_anomaly_model_card
from scripts.train_forecast import compute_psi_bins

__all__ = [
    "chronological_anomaly_split",
    "decide_anomaly_promotion",
    "evaluate_anomaly_detector",
    "select_best_isoforest_contamination",
    "select_best_zscore_threshold",
    "train_anomaly",
    "write_anomaly_model_card",
]


def chronological_anomaly_split(
    df: pd.DataFrame,
    train_frac: float = 0.50,
    val_frac: float = 0.20,
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Split movement records strictly chronologically into train, val, and test sets."""
    ordered = df.sort_values("movement_date").reset_index(drop=True)
    train_end = int(len(ordered) * train_frac)
    val_end = int(len(ordered) * (train_frac + val_frac))
    return (
        ordered.iloc[:train_end].copy(),
        ordered.iloc[train_end:val_end].copy(),
        ordered.iloc[val_end:].copy(),
    )


def decide_anomaly_promotion(metrics_by_model: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Promote IsolationForest when matching baseline precision or beating F1 by >= 0.02."""
    base = metrics_by_model["robust_zscore"]
    cand = metrics_by_model["isolation_forest"]

    if cand["precision"] >= base["precision"] or cand["f1"] >= base["f1"] + 0.02:
        return {
            "selected_algorithm": "isolation_forest",
            "is_baseline": False,
            "reason": (
                f"isolation_forest achieved precision={cand['precision']} "
                f"(recall={cand['recall']}, F1={cand['f1']}) vs robust_zscore "
                f"precision={base['precision']} (recall={base['recall']}, F1={base['f1']})"
            ),
        }
    return {
        "selected_algorithm": "robust_zscore",
        "is_baseline": True,
        "reason": (
            f"Served robust_zscore baseline (precision={base['precision']}, F1={base['f1']}) "
            f"over isolation_forest (precision={cand['precision']}, F1={cand['f1']})"
        ),
    }


def train_anomaly(
    registry_dir: Path,
    card_path: Path,
    df: pd.DataFrame | None = None,
    promote: bool = True,
) -> dict[str, Any]:
    """Train robust z-score baseline and IsolationForest detector and register winner."""
    data = (
        df
        if df is not None
        else generate_synthetic_stock_movements(
            n=2000, anomaly_rate=0.06, seed=DEFAULT_SEED, label_noise_rate=0.02
        )
    )
    train_df, val_df, test_df = chronological_anomaly_split(data, train_frac=0.50, val_frac=0.20)

    x_train = train_df[list(ANOMALY_FEATURE_COLUMNS)].to_numpy(dtype=float)
    x_val = val_df[list(ANOMALY_FEATURE_COLUMNS)].to_numpy(dtype=float)
    y_val = val_df["is_anomaly"].to_numpy(dtype=int)
    x_test = test_df[list(ANOMALY_FEATURE_COLUMNS)].to_numpy(dtype=float)
    y_test = test_df["is_anomaly"].to_numpy(dtype=int)

    chosen_thresh, zscore, val_z_metrics = select_best_zscore_threshold(x_train, x_val, y_val)
    chosen_contam, iso, val_iso_metrics = select_best_isoforest_contamination(x_train, x_val, y_val)

    metrics = {
        "robust_zscore": evaluate_anomaly_detector(zscore, x_test, y_test),
        "isolation_forest": evaluate_anomaly_detector(iso, x_test, y_test),
    }
    decision = decide_anomaly_promotion(metrics)
    selected_name = decision["selected_algorithm"]
    selected_estimator = iso if selected_name == "isolation_forest" else zscore

    feature_means = {col: float(train_df[col].mean()) for col in ANOMALY_FEATURE_COLUMNS}
    baseline_psi = {
        col: compute_psi_bins(train_df[col].to_numpy(dtype=float))
        for col in ANOMALY_FEATURE_COLUMNS
    }
    split_summary = {
        "train_rows": int(len(train_df)),
        "val_rows": int(len(val_df)),
        "val_anomalies": int(y_val.sum()),
        "test_rows": int(len(test_df)),
        "test_anomalies": int(y_test.sum()),
        "chosen_zscore_threshold": chosen_thresh,
        "chosen_isoforest_contamination": chosen_contam,
        "val_metrics": {
            "robust_zscore": val_z_metrics,
            "isolation_forest": val_iso_metrics,
        },
    }

    version = datetime.now(UTC).strftime("v%Y%m%d%H%M%S%f")
    artifact = {
        "estimator": selected_estimator,
        "feature_columns": list(ANOMALY_FEATURE_COLUMNS),
        "feature_means": feature_means,
        "is_synthetic": True,
        "dataset_label": DATASET_LABEL,
        "chosen_zscore_threshold": chosen_thresh,
        "chosen_isoforest_contamination": chosen_contam,
    }

    registry = ModelRegistry(registry_dir)
    registry.save_version(
        model_name="inventory_anomaly",
        version=version,
        artifact=artifact,
        metadata={
            "algorithm": selected_name,
            "is_baseline": decision["is_baseline"],
            "is_synthetic": True,
            "dataset_label": DATASET_LABEL,
            "seed": DEFAULT_SEED,
            "decision": decision,
            "split_summary": split_summary,
            "metrics": metrics,
            "selected_metrics": metrics[selected_name],
            "baseline_psi": baseline_psi,
        },
    )

    if promote:
        ptr = registry.get_pointer("inventory_anomaly")
        registry.promote_cas("inventory_anomaly", version, expected_cas_seq=ptr["cas_seq"])
        write_anomaly_model_card(card_path, version, decision, metrics, split_summary)

    return {
        "version": version,
        "algorithm": selected_name,
        "decision": decision,
        "metrics": metrics,
        "split_summary": split_summary,
    }


if __name__ == "__main__":
    result = train_anomaly(
        ML_ROOT / "registry",
        ML_ROOT / "docs" / "model_cards" / "inventory_anomaly.md",
        promote=True,
    )
    print(json.dumps({"synthetic": True, "dataset_label": DATASET_LABEL, **result}, indent=2))
