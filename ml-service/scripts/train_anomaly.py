import json
from datetime import datetime, timezone
from pathlib import Path
import sys
import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest
from sklearn.metrics import average_precision_score, f1_score, precision_score, recall_score
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

ML_ROOT = Path(__file__).resolve().parent.parent
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from app.features_v2 import ANOMALY_FEATURE_COLUMNS  # noqa: E402
from app.models.robust_zscore import RobustZScoreAnomalyDetector  # noqa: E402
from app.registry import ModelRegistry  # noqa: E402
from scripts.generate_synthetic_datasets import (  # noqa: E402
    DATASET_LABEL,
    DEFAULT_SEED,
    generate_synthetic_stock_movements,
)
from scripts.train_forecast import compute_psi_bins  # noqa: E402


def chronological_anomaly_split(
    df: pd.DataFrame,
    train_frac: float = 0.50,
    val_frac: float = 0.20,
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    ordered = df.sort_values("movement_date").reset_index(drop=True)
    train_end = int(len(ordered) * train_frac)
    val_end = int(len(ordered) * (train_frac + val_frac))
    train_df = ordered.iloc[:train_end].copy()
    val_df = ordered.iloc[train_end:val_end].copy()
    test_df = ordered.iloc[val_end:].copy()
    return train_df, val_df, test_df


def evaluate_anomaly_detector(estimator, X_eval: np.ndarray, y_true: np.ndarray) -> dict:
    raw_pred = estimator.predict(X_eval)
    y_pred = (raw_pred == -1).astype(int)
    anomaly_score = -estimator.decision_function(X_eval)
    return {
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 4),
        "f1": round(float(f1_score(y_true, y_pred, zero_division=0)), 4),
        "pr_auc": round(float(average_precision_score(y_true, anomaly_score)), 4),
        "flagged_count": int(y_pred.sum()),
        "true_anomalies": int(y_true.sum()),
    }


def select_best_zscore_threshold(
    X_train: np.ndarray,
    X_val: np.ndarray,
    y_val: np.ndarray,
    candidates: tuple[float, ...] = (2.0, 2.5, 3.0, 3.5, 4.0, 4.5),
) -> tuple[float, RobustZScoreAnomalyDetector, dict]:
    best_thresh = candidates[0]
    best_model = None
    best_metrics = None
    for thresh in candidates:
        model = RobustZScoreAnomalyDetector(threshold=thresh).fit(X_train)
        m = evaluate_anomaly_detector(model, X_val, y_val)
        if best_metrics is None or (m["f1"], m["precision"]) > (best_metrics["f1"], best_metrics["precision"]):
            best_thresh = thresh
            best_model = model
            best_metrics = m
    return best_thresh, best_model, best_metrics


def select_best_isoforest_contamination(
    X_train: np.ndarray,
    X_val: np.ndarray,
    y_val: np.ndarray,
    candidates: tuple[float, ...] = (0.04, 0.06, 0.08, 0.10, 0.12),
) -> tuple[float, Pipeline, dict]:
    best_contam = candidates[0]
    best_model = None
    best_metrics = None
    for contam in candidates:
        model = Pipeline(
            [
                ("scaler", StandardScaler()),
                (
                    "clf",
                    IsolationForest(
                        n_estimators=180,
                        contamination=contam,
                        random_state=DEFAULT_SEED,
                    ),
                ),
            ]
        )
        model.fit(X_train)
        m = evaluate_anomaly_detector(model, X_val, y_val)
        if best_metrics is None or (m["f1"], m["precision"]) > (best_metrics["f1"], best_metrics["precision"]):
            best_contam = contam
            best_model = model
            best_metrics = m
    return best_contam, best_model, best_metrics


def decide_anomaly_promotion(metrics_by_model: dict[str, dict]) -> dict:
    base = metrics_by_model["robust_zscore"]
    cand = metrics_by_model["isolation_forest"]

    if cand["precision"] >= base["precision"] or cand["f1"] >= base["f1"] + 0.02:
        return {
            "selected_algorithm": "isolation_forest",
            "is_baseline": False,
            "reason": (
                f"isolation_forest achieved precision={cand['precision']} (recall={cand['recall']}, F1={cand['f1']}) "
                f"vs robust_zscore precision={base['precision']} (recall={base['recall']}, F1={base['f1']})"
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


def write_anomaly_model_card(
    card_path: Path,
    version: str,
    decision: dict,
    metrics: dict,
    split_summary: dict,
) -> None:
    lines = [
        "# Model Card: Inventory Movement Anomaly Detector (`inventory_anomaly`)",
        "",
        f"- **Active Version**: `{version}`",
        f"- **Served Model**: `{decision['selected_algorithm']}` (`is_baseline={decision['is_baseline']}`)",
        f"- **Dataset Label**: **`{DATASET_LABEL}`** (seeded movement generator + injected synthetic anomalies, `seed={DEFAULT_SEED}`)",
        (
            f"- **Chronological 3-Way Split (Zero Test Threshold Leakage)**: "
            f"Train `{split_summary['train_rows']}` rows -> Validation (threshold tuning) `{split_summary['val_rows']}` rows (`{split_summary['val_anomalies']}` anomalies) -> "
            f"Held-out Test `{split_summary['test_rows']}` rows (`{split_summary['test_anomalies']}` anomalies)"
        ),
        (
            f"- **Validation-Tuned Parameters**: robust_zscore `threshold={split_summary['chosen_zscore_threshold']}`, "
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
        m = metrics[name]
        tag = " **(served)**" if name == decision["selected_algorithm"] else ""
        lines.append(
            f"| {name}{tag} | {m['precision']} | {m['recall']} | {m['f1']} | {m['pr_auc']} | {m['flagged_count']} / {m['true_anomalies']} |"
        )

    lines.extend([
        "",
        "## Synthetic Generator Difficulty & Design",
        "- Subtle injected anomalies (`1.4x–3.0x` normal volume, slow multi-step shrinkage drift, billing cost creep `1.15x–2.25x`, off-hours adjustments).",
        "- Normal non-anomalous seasonal/promotional spikes (`1.7x–2.8x` mean during daytime business hours `09:00–17:00`, `unit_cost_ratio ~ 1.0`) labelled normal (`is_anomaly=0`).",
        "- Symmetric `~2%` label noise in evaluation span reflecting warehouse audit mislabels.",
    ])

    card_path.parent.mkdir(parents=True, exist_ok=True)
    card_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def train_anomaly(
    registry_dir: Path,
    card_path: Path,
    df: pd.DataFrame | None = None,
    promote: bool = True,
) -> dict:
    data = (
        df
        if df is not None
        else generate_synthetic_stock_movements(n=2000, anomaly_rate=0.06, seed=DEFAULT_SEED, label_noise_rate=0.02)
    )
    train_df, val_df, test_df = chronological_anomaly_split(data, train_frac=0.50, val_frac=0.20)

    X_train = train_df[ANOMALY_FEATURE_COLUMNS].to_numpy(dtype=float)
    X_val = val_df[ANOMALY_FEATURE_COLUMNS].to_numpy(dtype=float)
    y_val = val_df["is_anomaly"].to_numpy(dtype=int)
    X_test = test_df[ANOMALY_FEATURE_COLUMNS].to_numpy(dtype=float)
    y_test = test_df["is_anomaly"].to_numpy(dtype=int)

    # Choose thresholds ONLY on the validation split (never the test split)
    chosen_thresh, zscore, val_z_metrics = select_best_zscore_threshold(X_train, X_val, y_val)
    chosen_contam, iso, val_iso_metrics = select_best_isoforest_contamination(X_train, X_val, y_val)

    metrics = {
        "robust_zscore": evaluate_anomaly_detector(zscore, X_test, y_test),
        "isolation_forest": evaluate_anomaly_detector(iso, X_test, y_test),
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

    version = datetime.now(timezone.utc).strftime("v%Y%m%d%H%M%S%f")
    artifact = {
        "estimator": selected_estimator,
        "feature_columns": ANOMALY_FEATURE_COLUMNS,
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
