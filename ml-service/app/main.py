from contextlib import asynccontextmanager
from datetime import date, timedelta
import hmac
import math
from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException, status
import numpy as np
import pandas as pd
from pydantic import BaseModel, Field

from app.config import Settings
from app.features import build_single_step_features
from app.registry import ModelRegistry


class HistoryPoint(BaseModel):
    date: date
    quantity: int = Field(..., ge=0)


class ForecastRequest(BaseModel):
    sku: str = Field(..., min_length=1, max_length=64)
    horizonDays: int = Field(default=14, ge=1, le=60)
    history: list[HistoryPoint] = Field(default_factory=list)


class ForecastPoint(BaseModel):
    date: date
    predictedQty: float
    lowerBound: float
    upperBound: float


class FeatureContribution(BaseModel):
    feature: str
    value: float
    contribution: float


class ForecastResponse(BaseModel):
    sku: str
    horizonDays: int
    modelName: str
    modelVersion: str
    algorithm: str
    metrics: dict[str, float]
    totalPredictedQty: float
    forecast: list[ForecastPoint]
    featureContributions: list[FeatureContribution]


def _compute_feature_contributions(
    estimator: Any,
    feature_row: np.ndarray,
    feature_columns: list[str],
    feature_means: dict[str, float],
    base_prediction: float,
) -> list[FeatureContribution]:
    contributions: list[FeatureContribution] = []
    for idx, col in enumerate(feature_columns):
        perturbed = feature_row.copy()
        perturbed[0, idx] = feature_means.get(col, float(feature_row[0, idx]))
        baseline_pred = float(max(0.0, estimator.predict(perturbed)[0]))
        contrib = float(base_prediction - baseline_pred)
        contributions.append(
            FeatureContribution(
                feature=col,
                value=round(float(feature_row[0, idx]), 3),
                contribution=round(contrib, 3),
            )
        )
    contributions.sort(key=lambda c: abs(c.contribution), reverse=True)
    return contributions


def create_app(custom_settings: Settings | None = None) -> FastAPI:
    settings = custom_settings or Settings()
    state: dict[str, Any] = {}

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        registry = ModelRegistry(settings.ML_REGISTRY_DIR)
        # Refuse startup if active demand_forecast model is missing or fails SHA-256 verification
        artifact, metadata = registry.load_active("demand_forecast")
        state["registry"] = registry
        state["models"] = {
            "demand_forecast": {
                "artifact": artifact,
                "metadata": metadata,
            }
        }
        yield
        state.clear()

    app = FastAPI(title="SupplyChainX ML Service", version="1.0.0", lifespan=lifespan)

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
        entry = state["models"]["demand_forecast"]
        artifact = entry["artifact"]
        meta = entry["metadata"]

        estimator = artifact["estimator"]
        feature_columns: list[str] = artifact["feature_columns"]
        feature_means: dict[str, float] = artifact["feature_means"]
        q10 = float(artifact.get("residual_q10", -2.0))
        q90 = float(artifact.get("residual_q90", 2.0))
        default_mean = float(artifact.get("default_sku_mean", 5.0))

        sorted_hist = sorted(req.history, key=lambda h: h.date)
        if sorted_hist:
            last_date = sorted_hist[-1].date
            history_vals = [float(h.quantity) for h in sorted_hist]
        else:
            last_date = date.today()
            history_vals = [default_mean] * 28

        if len(history_vals) < 28:
            pad_val = float(np.mean(history_vals)) if history_vals else default_mean
            history_vals = [pad_val] * (28 - len(history_vals)) + history_vals

        forecast_points: list[ForecastPoint] = []
        first_step_contribs: list[FeatureContribution] = []
        working_history = list(history_vals)

        for step in range(1, req.horizonDays + 1):
            target_dt = last_date + timedelta(days=step)
            feat_dict = build_single_step_features(pd.Timestamp(target_dt), working_history)
            X_step = np.array([[feat_dict[col] for col in feature_columns]], dtype=float)
            pred = float(max(0.0, estimator.predict(X_step)[0]))

            if step == 1:
                first_step_contribs = _compute_feature_contributions(
                    estimator, X_step, feature_columns, feature_means, pred
                )

            scale = math.sqrt(step)
            lower = max(0.0, pred + q10 * scale)
            upper = max(pred, pred + q90 * scale)

            forecast_points.append(
                ForecastPoint(
                    date=target_dt,
                    predictedQty=round(pred, 2),
                    lowerBound=round(lower, 2),
                    upperBound=round(upper, 2),
                )
            )
            working_history.append(pred)

        total_pred = round(sum(p.predictedQty for p in forecast_points), 2)
        selected_metrics = meta.get("selected_metrics", {})

        return ForecastResponse(
            sku=req.sku,
            horizonDays=req.horizonDays,
            modelName="demand_forecast",
            modelVersion=meta["version"],
            algorithm=meta["algorithm"],
            metrics={k: round(float(v), 4) for k, v in selected_metrics.items()},
            totalPredictedQty=total_pred,
            forecast=forecast_points,
            featureContributions=first_step_contribs,
        )

    return app


app = create_app()

