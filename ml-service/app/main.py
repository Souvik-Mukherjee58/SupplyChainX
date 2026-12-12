from contextlib import asynccontextmanager
from datetime import date, timedelta
import hmac
import math
import time
from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException, status
import numpy as np
import pandas as pd

from app.config import Settings
from app.observability import install_observability
from app.explain import (
    aggregate_daily_history_to_weekly as _aggregate_daily_history_to_weekly,
    compute_feature_contributions as _compute_feature_contributions,
    predict_single as _predict_single,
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


def create_app(custom_settings: Settings | None = None) -> FastAPI:
    settings = custom_settings or Settings()
    state: dict[str, Any] = {}

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        registry = ModelRegistry(settings.ML_REGISTRY_DIR)
        loaded_models: dict[str, dict[str, Any]] = {}
        for model_name in ("demand_forecast", "delivery_delay", "inventory_anomaly"):
            artifact, metadata = registry.load_active(model_name)
            loaded_models[model_name] = {
                "artifact": artifact,
                "metadata": metadata,
            }
        state["registry"] = registry
        state["models"] = loaded_models
        yield
        state.clear()

    app = FastAPI(title="SupplyChainX ML Service", version="1.1.0", lifespan=lifespan)
    metrics_store = install_observability(app, state, settings)

    def verify_internal_token(x_internal_token: str | None = Header(default=None)):
        if not x_internal_token or not hmac.compare_digest(
            x_internal_token, settings.ML_INTERNAL_TOKEN
        ):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or missing internal service token",
            )

    @app.get("/health")
    def health():
        active_models = {
            name: entry["metadata"]["version"]
            for name, entry in state.get("models", {}).items()
        }
        return {"status": "ok", "active_models": active_models}

    @app.post("/forecast", response_model=ForecastResponse, dependencies=[Depends(verify_internal_token)])
    def forecast(req: ForecastRequest):
        t0 = time.perf_counter()
        entry = state["models"]["demand_forecast"]
        artifact = entry["artifact"]
        meta = entry["metadata"]

        estimator = artifact["estimator"]
        feature_columns: list[str] = artifact["feature_columns"]
        feature_means: dict[str, float] = artifact["feature_means"]
        use_log_target = bool(artifact.get("use_log_target", False))
        q10 = float(artifact.get("residual_q10", -2.0))
        q90 = float(artifact.get("residual_q90", 2.0))
        default_mean = float(artifact.get("default_sku_mean", 10.0))

        last_week_start, working_history = _aggregate_daily_history_to_weekly(
            req.history, default_mean
        )
        horizon_weeks = max(1, math.ceil(req.horizonDays / 7))

        forecast_points: list[ForecastPoint] = []
        first_step_contribs: list[FeatureContribution] = []

        for step in range(1, horizon_weeks + 1):
            target_week = last_week_start + timedelta(weeks=step)
            feat_dict = build_single_step_weekly_features(pd.Timestamp(target_week), working_history)
            X_step = np.array([[feat_dict[col] for col in feature_columns]], dtype=float)
            pred = _predict_single(estimator, X_step, use_log_target)

            if step == 1:
                first_step_contribs = _compute_feature_contributions(
                    estimator, X_step, feature_columns, feature_means, pred, use_log_target
                )

            scale = math.sqrt(step)
            lower = max(0.0, pred + q10 * scale)
            upper = max(pred, pred + q90 * scale)

            forecast_points.append(
                ForecastPoint(
                    date=target_week,
                    predictedQty=round(pred, 2),
                    lowerBound=round(lower, 2),
                    upperBound=round(upper, 2),
                )
            )
            working_history.append(pred)

        total_pred = round(sum(p.predictedQty for p in forecast_points), 2)
        selected_metrics = meta.get("selected_metrics", {})
        metrics_store.observe_prediction("demand_forecast", meta["version"], "ok", time.perf_counter() - t0)

        return ForecastResponse(
            sku=req.sku,
            horizonDays=req.horizonDays,
            granularity="weekly",
            modelName="demand_forecast",
            modelVersion=meta["version"],
            algorithm=meta["algorithm"],
            isBaseline=bool(meta.get("is_baseline", meta["algorithm"] == "seasonal_naive")),
            metrics={k: round(float(v), 4) for k, v in selected_metrics.items()},
            totalPredictedQty=total_pred,
            forecast=forecast_points,
            featureContributions=first_step_contribs,
        )

    @app.post(
        "/predict/delivery-delay",
        response_model=DeliveryDelayResponse,
        dependencies=[Depends(verify_internal_token)],
    )
    def predict_delivery_delay(req: DeliveryDelayRequest):
        t0 = time.perf_counter()
        entry = state["models"]["delivery_delay"]
        artifact = entry["artifact"]
        meta = entry["metadata"]

        estimator = artifact["estimator"]
        feature_columns: list[str] = artifact.get("feature_columns", DELAY_FEATURE_COLUMNS)
        feature_means: dict[str, float] = artifact.get("feature_means", {})

        payload = {
            "lead_time_days": req.leadTimeDays,
            "distance_km": req.distanceKm,
            "carrier_reliability": req.carrierReliability,
            "supplier_on_time_rate": req.supplierOnTimeRate,
            "order_qty": req.orderQty,
            "order_value_paise": req.orderValuePaise,
            "is_peak_season": req.isPeakSeason,
            "weather_risk_score": req.weatherRiskScore,
        }
        X = delay_payload_to_vector(payload)
        prob = float(estimator.predict_proba(X)[0, 1])

        contribs: list[FeatureContribution] = []
        for idx, col in enumerate(feature_columns):
            perturbed = X.copy()
            perturbed[0, idx] = feature_means.get(col, float(X[0, idx]))
            base_prob = float(estimator.predict_proba(perturbed)[0, 1])
            contribs.append(
                FeatureContribution(
                    feature=col,
                    value=round(float(X[0, idx]), 4),
                    contribution=round(prob - base_prob, 4),
                )
            )
        contribs.sort(key=lambda c: abs(c.contribution), reverse=True)

        operating_threshold = float(artifact.get("operating_threshold", 0.5))
        predicted_delayed = prob >= operating_threshold
        high_cutoff = max(0.65, round(operating_threshold + 0.15, 2))
        risk_level = "high" if prob >= high_cutoff else "medium" if predicted_delayed else "low"
        selected_metrics = {
            k: round(float(v), 4)
            for k, v in meta.get("selected_metrics", {}).items()
            if isinstance(v, (int, float))
        }
        metrics_store.observe_prediction("delivery_delay", meta["version"], "ok", time.perf_counter() - t0)

        return DeliveryDelayResponse(
            delayedProbability=round(prob, 4),
            predictedDelayed=predicted_delayed,
            riskLevel=risk_level,
            modelName="delivery_delay",
            modelVersion=meta["version"],
            algorithm=meta["algorithm"],
            isBaseline=bool(meta.get("is_baseline", False)),
            isSyntheticData=bool(meta.get("is_synthetic", True)),
            datasetLabel=str(meta.get("dataset_label", "synthetic")),
            metrics=selected_metrics,
            featureContributions=contribs,
        )

    @app.post(
        "/predict/inventory-anomaly",
        response_model=AnomalyResponse,
        dependencies=[Depends(verify_internal_token)],
    )
    def predict_inventory_anomaly(req: AnomalyRequest):
        t0 = time.perf_counter()
        entry = state["models"]["inventory_anomaly"]
        artifact = entry["artifact"]
        meta = entry["metadata"]

        estimator = artifact["estimator"]
        feature_columns: list[str] = artifact.get("feature_columns", ANOMALY_FEATURE_COLUMNS)
        feature_means: dict[str, float] = artifact.get("feature_means", {})

        payload = {
            "abs_qty": req.absQty,
            "qty_to_avg_ratio": req.qtyToAvgRatio,
            "qty_z_vs_product": req.qtyZVsProduct,
            "is_negative_adjustment": req.isNegativeAdjustment,
            "hour_of_day": req.hourOfDay,
            "unit_cost_ratio": req.unitCostRatio,
        }
        X = anomaly_payload_to_vector(payload)
        pred_label = int(estimator.predict(X)[0])
        is_anomaly = pred_label == -1
        raw_score = float(-estimator.decision_function(X)[0])

        contribs: list[FeatureContribution] = []
        for idx, col in enumerate(feature_columns):
            perturbed = X.copy()
            perturbed[0, idx] = feature_means.get(col, float(X[0, idx]))
            base_score = float(-estimator.decision_function(perturbed)[0])
            contribs.append(
                FeatureContribution(
                    feature=col,
                    value=round(float(X[0, idx]), 4),
                    contribution=round(raw_score - base_score, 4),
                )
            )
        contribs.sort(key=lambda c: abs(c.contribution), reverse=True)

        severity = "critical" if (is_anomaly and raw_score >= 0.12) else "warning" if is_anomaly else "normal"
        selected_metrics = {
            k: round(float(v), 4)
            for k, v in meta.get("selected_metrics", {}).items()
            if isinstance(v, (int, float))
        }
        metrics_store.observe_prediction("inventory_anomaly", meta["version"], "ok", time.perf_counter() - t0)

        return AnomalyResponse(
            isAnomaly=is_anomaly,
            anomalyScore=round(raw_score, 4),
            severity=severity,
            modelName="inventory_anomaly",
            modelVersion=meta["version"],
            algorithm=meta["algorithm"],
            isBaseline=bool(meta.get("is_baseline", False)),
            isSyntheticData=bool(meta.get("is_synthetic", True)),
            datasetLabel=str(meta.get("dataset_label", "synthetic")),
            metrics=selected_metrics,
            featureContributions=contribs,
        )

    return app


app = create_app()
