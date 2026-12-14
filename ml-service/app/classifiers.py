"""Delivery-delay and inventory-anomaly runners: score a request against a verified loaded model."""

from typing import Any

from app.features_v2 import (
    ANOMALY_FEATURE_COLUMNS,
    DELAY_FEATURE_COLUMNS,
    anomaly_payload_to_vector,
    delay_payload_to_vector,
)
from app.model_runtime import LoadedModel, compute_ablation_contributions, extract_numeric_metrics
from app.schemas import AnomalyRequest, AnomalyResponse, DeliveryDelayRequest, DeliveryDelayResponse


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

    contribs = compute_ablation_contributions(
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
        metrics=extract_numeric_metrics(meta),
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

    contribs = compute_ablation_contributions(
        lambda row: float(-estimator.decision_function(row)[0]),
        features,
        feature_columns,
        feature_means,
        raw_score,
    )

    severity = (
        "critical" if (is_anomaly and raw_score >= 0.12) else "warning" if is_anomaly else "normal"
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
        metrics=extract_numeric_metrics(meta),
        feature_contributions=contribs,
    )
