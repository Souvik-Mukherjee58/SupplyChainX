"""Model registry bundle loader and pure typed ML inference services."""

import math
from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path
from typing import Any

import numpy as np
import numpy.typing as npt

from app.exceptions import ModelUnavailableError
from app.explain import (
    aggregate_daily_history_to_weekly,
    compute_feature_contributions,
    predict_single,
)
from app.features import build_single_step_weekly_features
from app.features_v2 import (
    ANOMALY_FEATURE_COLUMNS,
    DELAY_FEATURE_COLUMNS,
    anomaly_payload_to_vector,
    delay_payload_to_vector,
)
from app.registry import ModelRegistry
from app.schemas import (
    AnomalyRequest,
    AnomalyResponse,
    DeliveryDelayRequest,
    DeliveryDelayResponse,
    FeatureContribution,
    ForecastPoint,
    ForecastRequest,
    ForecastResponse,
)

MODEL_NAMES: tuple[str, ...] = ("demand_forecast", "delivery_delay", "inventory_anomaly")


@dataclass(frozen=True)
class LoadedModel:
    """Verified active model artifact and immutable metadata snapshot."""

    artifact: dict[str, Any]
    metadata: dict[str, Any]


class ModelRegistryBundle:
    """Single registry loader managing verified active ML models for an app lifecycle."""

    def __init__(self, registry_dir: Path) -> None:
        self.registry = ModelRegistry(registry_dir)
        self._models: dict[str, LoadedModel] = {}

    def load_all(self) -> None:
        """Verify SHA-256 checksums and load every required active model into memory."""
        loaded: dict[str, LoadedModel] = {}
        for model_name in MODEL_NAMES:
            artifact, metadata = self.registry.load_active(model_name)
            estimator = artifact.get("estimator")
            if estimator is not None and hasattr(estimator, "n_jobs"):
                # Avoid OpenMP/joblib worker thrashing under concurrent API requests.
                estimator.n_jobs = 1
            loaded[model_name] = LoadedModel(artifact=artifact, metadata=metadata)
        self._models = loaded

    def clear(self) -> None:
        """Clear loaded model references on service shutdown."""
        self._models = {}

    def get(self, model_name: str) -> LoadedModel:
        """Return loaded model entry or raise ModelUnavailableError."""
        entry = self._models.get(model_name)
        if entry is None:
            raise ModelUnavailableError.for_model(model_name)
        return entry

    def active_versions(self) -> dict[str, str]:
        """Return mapping from loaded model name to active version string."""
        return {
            name: str(entry.metadata["version"])
            for name, entry in self._models.items()
        }

    def snapshot_metadata(self) -> dict[str, dict[str, Any]]:
        """Return model metadata dicts for Prometheus exposition."""
        return {name: entry.metadata for name, entry in self._models.items()}


def _extract_numeric_metrics(metadata: dict[str, Any]) -> dict[str, float]:
    raw_metrics = metadata.get("selected_metrics", {})
    if not isinstance(raw_metrics, dict):
        return {}
    return {
        str(key): round(float(val), 4)
        for key, val in raw_metrics.items()
        if isinstance(val, int | float) and not isinstance(val, bool)
    }


def _compute_ablation_contributions(
    scorer: Any,
    features: npt.NDArray[np.float64],
    feature_columns: list[str],
    feature_means: dict[str, float],
    base_score: float,
) -> list[FeatureContribution]:
    contributions: list[FeatureContribution] = []
    for idx, col in enumerate(feature_columns):
        perturbed = features.copy()
        perturbed[0, idx] = feature_means.get(col, float(features[0, idx]))
        baseline_score = float(scorer(perturbed))
        contributions.append(
            FeatureContribution(
                feature=col,
                value=round(float(features[0, idx]), 4),
                contribution=round(base_score - baseline_score, 4),
            )
        )
    contributions.sort(key=lambda item: abs(item.contribution), reverse=True)
    return contributions


def run_demand_forecast(loaded: LoadedModel, req: ForecastRequest) -> ForecastResponse:
    """Compute multi-step weekly demand forecast, 80% bounds, and feature contributions."""
    artifact = loaded.artifact
    meta = loaded.metadata

    estimator = artifact["estimator"]
    feature_columns: list[str] = list(artifact["feature_columns"])
    feature_means: dict[str, float] = dict(artifact["feature_means"])
    use_log_target = bool(artifact.get("use_log_target", False))
    q10 = float(artifact.get("residual_q10", -2.0))
    q90 = float(artifact.get("residual_q90", 2.0))
    default_mean = float(artifact.get("default_sku_mean", 10.0))

    last_week_start, working_history = aggregate_daily_history_to_weekly(
        req.history,
        default_mean,
    )
    horizon_weeks = max(1, math.ceil(req.horizon_days / 7))

    forecast_points: list[ForecastPoint] = []
    first_step_contribs: list[FeatureContribution] = []

    for step in range(1, horizon_weeks + 1):
        target_week = last_week_start + timedelta(weeks=step)
        feat_dict = build_single_step_weekly_features(target_week, working_history)
        x_step = np.array([[feat_dict[col] for col in feature_columns]], dtype=np.float64)
        pred = predict_single(estimator, x_step, use_log_target)

        if step == 1:
            first_step_contribs = compute_feature_contributions(
                estimator, x_step, feature_columns, feature_means, pred, use_log_target
            )

        scale = math.sqrt(step)
        lower = max(0.0, pred + q10 * scale)
        upper = max(pred, pred + q90 * scale)

        forecast_points.append(
            ForecastPoint(
                date=target_week,
                predicted_qty=round(pred, 2),
                lower_bound=round(lower, 2),
                upper_bound=round(upper, 2),
            )
        )
        working_history.append(pred)

    total_pred = round(sum(point.predicted_qty for point in forecast_points), 2)
    return ForecastResponse(
        sku=req.sku,
        horizon_days=req.horizon_days,
        granularity="weekly",
        model_name="demand_forecast",
        model_version=str(meta["version"]),
        algorithm=str(meta["algorithm"]),
        is_baseline=bool(meta.get("is_baseline", meta["algorithm"] == "seasonal_naive")),
        metrics=_extract_numeric_metrics(meta),
        total_predicted_qty=total_pred,
        forecast=forecast_points,
        feature_contributions=first_step_contribs,
    )


def run_delivery_delay(loaded: LoadedModel, req: DeliveryDelayRequest) -> DeliveryDelayResponse:
    """Predict shipment delay probability and return per-feature probability contributions."""
    artifact = loaded.artifact
    meta = loaded.metadata

    estimator = artifact["estimator"]
    feature_columns: list[str] = list(artifact.get("feature_columns", DELAY_FEATURE_COLUMNS))
    feature_means: dict[str, float] = dict(artifact.get("feature_means", {}))

    payload: dict[str, Any] = {
        "lead_time_days": req.lead_time_days,
        "distance_km": req.distance_km,
        "carrier_reliability": req.carrier_reliability,
        "supplier_on_time_rate": req.supplier_on_time_rate,
        "order_qty": req.order_qty,
        "order_value_paise": req.order_value_paise,
        "is_peak_season": req.is_peak_season,
        "weather_risk_score": req.weather_risk_score,
    }
    features = delay_payload_to_vector(payload)
    prob = float(estimator.predict_proba(features)[0, 1])

    contribs = _compute_ablation_contributions(
        lambda row: float(estimator.predict_proba(row)[0, 1]),
        features,
        feature_columns,
        feature_means,
        prob,
    )

    operating_threshold = float(artifact.get("operating_threshold", 0.5))
    predicted_delayed = prob >= operating_threshold
    high_cutoff = max(0.65, round(operating_threshold + 0.15, 2))
    risk_level = "high" if prob >= high_cutoff else "medium" if predicted_delayed else "low"

    return DeliveryDelayResponse(
        delayed_probability=round(prob, 4),
        predicted_delayed=predicted_delayed,
        risk_level=risk_level,
        model_name="delivery_delay",
        model_version=str(meta["version"]),
        algorithm=str(meta["algorithm"]),
        is_baseline=bool(meta.get("is_baseline", False)),
        is_synthetic_data=bool(meta.get("is_synthetic", True)),
        dataset_label=str(meta.get("dataset_label", "synthetic")),
        metrics=_extract_numeric_metrics(meta),
        feature_contributions=contribs,
    )


def run_inventory_anomaly(loaded: LoadedModel, req: AnomalyRequest) -> AnomalyResponse:
    """Detect inventory movement anomalies and compute per-feature abnormality scores."""
    artifact = loaded.artifact
    meta = loaded.metadata

    estimator = artifact["estimator"]
    feature_columns: list[str] = list(artifact.get("feature_columns", ANOMALY_FEATURE_COLUMNS))
    feature_means: dict[str, float] = dict(artifact.get("feature_means", {}))

    payload: dict[str, Any] = {
        "abs_qty": req.abs_qty,
        "qty_to_avg_ratio": req.qty_to_avg_ratio,
        "qty_z_vs_product": req.qty_z_vs_product,
        "is_negative_adjustment": req.is_negative_adjustment,
        "hour_of_day": req.hour_of_day,
        "unit_cost_ratio": req.unit_cost_ratio,
    }
    features = anomaly_payload_to_vector(payload)
    pred_label = int(estimator.predict(features)[0])
    is_anomaly = pred_label == -1
    raw_score = float(-estimator.decision_function(features)[0])

    contribs = _compute_ablation_contributions(
        lambda row: float(-estimator.decision_function(row)[0]),
        features,
        feature_columns,
        feature_means,
        raw_score,
    )

    severity = (
        "critical"
        if (is_anomaly and raw_score >= 0.12)
        else "warning"
        if is_anomaly
        else "normal"
    )

    return AnomalyResponse(
        is_anomaly=is_anomaly,
        anomaly_score=round(raw_score, 4),
        severity=severity,
        model_name="inventory_anomaly",
        model_version=str(meta["version"]),
        algorithm=str(meta["algorithm"]),
        is_baseline=bool(meta.get("is_baseline", False)),
        is_synthetic_data=bool(meta.get("is_synthetic", True)),
        dataset_label=str(meta.get("dataset_label", "synthetic")),
        metrics=_extract_numeric_metrics(meta),
        feature_contributions=contribs,
    )

