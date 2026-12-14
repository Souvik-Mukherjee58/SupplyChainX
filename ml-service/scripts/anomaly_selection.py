"""Validation-split selection for the anomaly detector (metrics, z-score cutoff, contamination)."""

from typing import Any

import numpy as np
from sklearn.ensemble import IsolationForest
from sklearn.metrics import average_precision_score, f1_score, precision_score, recall_score
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from app.models.robust_zscore import RobustZScoreAnomalyDetector
from scripts.generate_synthetic_datasets import DEFAULT_SEED


def evaluate_anomaly_detector(
    estimator: Any,
    x_eval: np.ndarray,
    y_true: np.ndarray,
) -> dict[str, Any]:
    """Compute precision, recall, F1, PR-AUC, and flagged anomaly counts."""
    raw_pred = estimator.predict(x_eval)
    y_pred = (raw_pred == -1).astype(int)
    anomaly_score = -estimator.decision_function(x_eval)
    return {
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 4),
        "f1": round(float(f1_score(y_true, y_pred, zero_division=0)), 4),
        "pr_auc": round(float(average_precision_score(y_true, anomaly_score)), 4),
        "flagged_count": int(y_pred.sum()),
        "true_anomalies": int(y_true.sum()),
    }


def select_best_zscore_threshold(
    x_train: np.ndarray,
    x_val: np.ndarray,
    y_val: np.ndarray,
    candidates: tuple[float, ...] = (2.0, 2.5, 3.0, 3.5, 4.0, 4.5),
) -> tuple[float, RobustZScoreAnomalyDetector, dict[str, Any]]:
    """Tune robust z-score cutoff strictly on validation split."""
    best_thresh = candidates[0]
    best_model: RobustZScoreAnomalyDetector | None = None
    best_metrics: dict[str, Any] | None = None
    for thresh in candidates:
        model = RobustZScoreAnomalyDetector(threshold=thresh).fit(x_train)
        metric = evaluate_anomaly_detector(model, x_val, y_val)
        if best_metrics is None or (metric["f1"], metric["precision"]) > (
            best_metrics["f1"],
            best_metrics["precision"],
        ):
            best_thresh = thresh
            best_model = model
            best_metrics = metric
    assert best_model is not None and best_metrics is not None
    return best_thresh, best_model, best_metrics


def select_best_isoforest_contamination(
    x_train: np.ndarray,
    x_val: np.ndarray,
    y_val: np.ndarray,
    candidates: tuple[float, ...] = (0.04, 0.06, 0.08, 0.10, 0.12),
) -> tuple[float, Pipeline, dict[str, Any]]:
    """Tune IsolationForest contamination parameter strictly on validation split."""
    best_contam = candidates[0]
    best_model: Pipeline | None = None
    best_metrics: dict[str, Any] | None = None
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
        model.fit(x_train)
        metric = evaluate_anomaly_detector(model, x_val, y_val)
        if best_metrics is None or (metric["f1"], metric["precision"]) > (
            best_metrics["f1"],
            best_metrics["precision"],
        ):
            best_contam = contam
            best_model = model
            best_metrics = metric
    assert best_model is not None and best_metrics is not None
    return best_contam, best_model, best_metrics
