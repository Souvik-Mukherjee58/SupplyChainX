"""Model registry bundle loader and pure typed ML inference services."""

import math
from datetime import timedelta
from pathlib import Path
from typing import Any

import numpy as np

from app.classifiers import run_delivery_delay as run_delivery_delay
from app.classifiers import run_inventory_anomaly as run_inventory_anomaly
from app.exceptions import ModelUnavailableError
from app.explain import (
    aggregate_daily_history_to_weekly,
    compute_feature_contributions,
    observed_weekly_series,
    predict_single,
)
from app.features import build_single_step_weekly_features
from app.model_runtime import LoadedModel, extract_numeric_metrics
from app.registry import ModelRegistry
from app.schemas import (
    FeatureContribution,
    ForecastPoint,
    ForecastRequest,
    ForecastResponse,
)
from app.shared_catalog import load_shared_json

MODEL_NAMES: tuple[str, ...] = tuple(str(name) for name in load_shared_json("mlModelNames.json"))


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
        return {name: str(entry.metadata["version"]) for name, entry in self._models.items()}

    def snapshot_metadata(self) -> dict[str, dict[str, Any]]:
        """Return model metadata dicts for Prometheus exposition."""
        return {name: entry.metadata for name, entry in self._models.items()}


MIN_HISTORY_WEEKS = 2
FULL_HISTORY_WEEKS = 8


def interval_scale_for(sku_level: float, reference_level: float) -> float:
    """Ratio of this SKU's weekly demand to the training panel's average SKU.

    Interval residuals are in the training panel's units; multiplying by this ratio puts them in
    the SKU's own units, so a slow mover's band is not as wide as a best seller's.
    """
    if reference_level <= 0:
        return 1.0
    return max(0.0, sku_level) / reference_level


# Features measured in units of quantity; rescaled with the SKU's level (week/month are not).
_QTY_FEATURE_PREFIXES: tuple[str, ...] = ("lag_", "rolling_")


def level_scale_for(sku_level: float, reference_level: float) -> float:
    """Factor that brings this SKU's history to the training panel's level (F9).

    The model was trained on the 50 best sellers; trees cannot extrapolate outside the levels they
    saw, so a slow mover's history was forecast as if it were a best seller's. Its history is
    scaled up to the panel's average level, forecast there, and the forecast scaled back. The
    stratified backtest (scripts/forecast_backtest.py) chose this over routing to a moving average.
    """
    if sku_level <= 0 or reference_level <= 0:
        return 1.0
    return reference_level / sku_level


def _rescale_contributions(
    contribs: list[FeatureContribution], scale: float
) -> list[FeatureContribution]:
    """Feature contributions computed on the scaled history, put back in the SKU's own units."""
    out: list[FeatureContribution] = []
    for item in contribs:
        is_qty = item.feature.startswith(_QTY_FEATURE_PREFIXES)
        out.append(
            FeatureContribution(
                feature=item.feature,
                value=round(item.value / scale, 3) if is_qty else item.value,
                contribution=round(item.contribution / scale, 3),
            )
        )
    return out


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
    # The residual quantiles were measured on the training panel, whose average SKU sells
    # `default_sku_mean` a week; they are rescaled to this SKU's own weekly level below.
    reference_level = float(artifact.get("default_sku_mean", 0.0))

    history_weeks = len(observed_weekly_series(req.history)[1]) if req.history else 0
    if history_weeks < MIN_HISTORY_WEEKS:
        return ForecastResponse(
            sku=req.sku,
            horizon_days=req.horizon_days,
            granularity="weekly",
            model_name="demand_forecast",
            model_version=str(meta["version"]),
            algorithm=str(meta["algorithm"]),
            is_baseline=bool(meta.get("is_baseline", meta["algorithm"] == "seasonal_naive")),
            metrics=extract_numeric_metrics(meta),
            total_predicted_qty=0.0,
            forecast=[],
            feature_contributions=[],
            status="insufficient_history",
            history_weeks=history_weeks,
        )

    last_week_start, observed = observed_weekly_series(req.history)
    _, weekly_history = aggregate_daily_history_to_weekly(req.history)
    sku_level = float(np.mean(observed))
    interval_scale = interval_scale_for(sku_level, reference_level)
    # The model runs on the history scaled to the training panel's level (F9).
    level_scale = level_scale_for(sku_level, reference_level)
    working_history = [q * level_scale for q in weekly_history]
    horizon_weeks = max(1, math.ceil(req.horizon_days / 7))

    forecast_points: list[ForecastPoint] = []
    first_step_contribs: list[FeatureContribution] = []

    for step in range(1, horizon_weeks + 1):
        target_week = last_week_start + timedelta(weeks=step)
        feat_dict = build_single_step_weekly_features(target_week, working_history)
        x_step = np.array([[feat_dict[col] for col in feature_columns]], dtype=np.float64)
        scaled_pred = predict_single(estimator, x_step, use_log_target)
        pred = scaled_pred / level_scale

        if step == 1:
            first_step_contribs = _rescale_contributions(
                compute_feature_contributions(
                    estimator, x_step, feature_columns, feature_means, scaled_pred, use_log_target
                ),
                level_scale,
            )

        widen = interval_scale * math.sqrt(step)
        lower = max(0.0, pred + q10 * widen)
        upper = max(pred, pred + q90 * widen)

        forecast_points.append(
            ForecastPoint(
                date=target_week,
                predicted_qty=round(pred, 2),
                lower_bound=round(lower, 2),
                upper_bound=round(upper, 2),
            )
        )
        working_history.append(scaled_pred)

    total_pred = round(sum(point.predicted_qty for point in forecast_points), 2)
    return ForecastResponse(
        sku=req.sku,
        horizon_days=req.horizon_days,
        granularity="weekly",
        model_name="demand_forecast",
        model_version=str(meta["version"]),
        algorithm=str(meta["algorithm"]),
        is_baseline=bool(meta.get("is_baseline", meta["algorithm"] == "seasonal_naive")),
        metrics=extract_numeric_metrics(meta),
        total_predicted_qty=total_pred,
        forecast=forecast_points,
        feature_contributions=first_step_contribs,
        status="ok" if history_weeks >= FULL_HISTORY_WEEKS else "low_history",
        history_weeks=history_weeks,
    )
