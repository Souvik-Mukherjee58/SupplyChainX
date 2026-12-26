"""Demand forecast inference: the policy-selected method, weekly points with 80% bounds (F9, G1)."""

import math
from datetime import date, timedelta
from typing import Any

import numpy as np

from app.calendar_shrinkage import CALENDAR_FEATURES, calendar_weight, shrunk_prediction
from app.explain import (
    aggregate_daily_history_to_weekly,
    compute_feature_contributions,
    observed_weekly_series,
)
from app.features import build_single_step_weekly_features
from app.forecast_policy import BASELINES, MODEL_METHOD, UNCLASSIFIED, method_for
from app.forecast_total import horizon_total
from app.lead_time_quantile import lead_time_demand
from app.model_runtime import LoadedModel, extract_numeric_metrics
from app.schemas import (
    FeatureContribution,
    ForecastPoint,
    ForecastRequest,
    ForecastResponse,
    LeadTimeDemandOut,
)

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
    contribs: list[FeatureContribution], scale: float, calendar: float = 1.0
) -> list[FeatureContribution]:
    """Contributions on the scaled history, in the SKU's own units; calendar ones shrunk (E3)."""
    out: list[FeatureContribution] = []
    for item in contribs:
        is_qty = item.feature.startswith(_QTY_FEATURE_PREFIXES)
        weight = calendar if item.feature in CALENDAR_FEATURES else 1.0
        out.append(
            FeatureContribution(
                feature=item.feature,
                value=round(item.value / scale, 3) if is_qty else item.value,
                contribution=round(item.contribution * weight / scale, 3),
            )
        )
    return sorted(out, key=lambda item: abs(item.contribution), reverse=True)


def _model_path(
    artifact: dict[str, Any],
    weekly_history: list[float],
    last_week_start: date,
    horizon_weeks: int,
    sku_level: float,
    history_weeks: int,
) -> tuple[list[float], list[FeatureContribution]]:
    """The model's weekly forecasts and first-step contributions; calendar shrunk by history."""
    estimator = artifact["estimator"]
    feature_columns: list[str] = list(artifact["feature_columns"])
    feature_means: dict[str, float] = dict(artifact["feature_means"])
    use_log_target = bool(artifact.get("use_log_target", False))
    # The model runs on the history scaled to the training panel's level (F9).
    level_scale = level_scale_for(sku_level, float(artifact.get("default_sku_mean", 0.0)))
    working_history = [q * level_scale for q in weekly_history]
    calendar = calendar_weight(history_weeks, artifact.get("calendar_shrinkage"))
    preds: list[float] = []
    contribs: list[FeatureContribution] = []
    for step in range(1, horizon_weeks + 1):
        target_week = last_week_start + timedelta(weeks=step)
        feat_dict = build_single_step_weekly_features(target_week, working_history)
        x_step = np.array([[feat_dict[col] for col in feature_columns]], dtype=np.float64)
        scaled_pred, unshrunk = shrunk_prediction(
            estimator, x_step, feature_columns, use_log_target, calendar, target_week
        )
        if step == 1:
            contribs = _rescale_contributions(
                compute_feature_contributions(
                    estimator, x_step, feature_columns, feature_means, unshrunk, use_log_target
                ),
                level_scale,
                calendar,
            )
        preds.append(scaled_pred / level_scale)
        working_history.append(scaled_pred)
    return preds, contribs


def _forecast_points(
    preds: list[float], last_week_start: date, interval_scale: float, q10: float, q90: float
) -> list[ForecastPoint]:
    """Weekly points with the 80% band: training residual quantiles at the SKU's level."""
    points: list[ForecastPoint] = []
    for step, pred in enumerate(preds, start=1):
        widen = interval_scale * math.sqrt(step)
        points.append(
            ForecastPoint(
                date=last_week_start + timedelta(weeks=step),
                predicted_qty=round(pred, 2),
                lower_bound=round(max(0.0, pred + q10 * widen), 2),
                upper_bound=round(max(pred, pred + q90 * widen), 2),
            )
        )
    return points


def _response(
    meta: dict[str, Any],
    req: ForecastRequest,
    points: list[ForecastPoint],
    contribs: list[FeatureContribution],
    *,
    status: str,
    history_weeks: int,
    method: str,
    stratum: str,
    lead_time: LeadTimeDemandOut | None = None,
) -> ForecastResponse:
    """The forecast response; `method` says what produced it (G1)."""
    return ForecastResponse(
        sku=req.sku,
        horizon_days=req.horizon_days,
        granularity="weekly",
        model_name="demand_forecast",
        model_version=str(meta["version"]),
        algorithm=str(meta["algorithm"]),
        is_baseline=bool(meta.get("is_baseline", meta["algorithm"] == "seasonal_naive")),
        metrics=extract_numeric_metrics(meta),
        total_predicted_qty=horizon_total(points, req.horizon_days),
        forecast=points,
        feature_contributions=contribs,
        status=status,
        history_weeks=history_weeks,
        method=method,
        stratum=stratum,
        lead_time_demand=lead_time,
    )


def _lead_time_out(
    req: ForecastRequest, observed: list[float], preds: list[float], stratum: str, policy: Any
) -> LeadTimeDemandOut | None:
    """H1: the demand quantile over the protection period, when a service level was asked for."""
    if req.service_level is None:
        return None
    protection_days = req.protection_days or req.horizon_days
    result = lead_time_demand(
        weekly=observed,
        point_sum=lambda weeks: float(sum(preds[:weeks])),
        protection_weeks=protection_days / 7,
        service_level=req.service_level,
        stratum=stratum,
        policy=policy,
    )
    return LeadTimeDemandOut(
        service_level=req.service_level,
        protection_days=protection_days,
        mean=result.mean,
        quantile=result.quantile,
        method=result.method,
    )


def run_demand_forecast(loaded: LoadedModel, req: ForecastRequest) -> ForecastResponse:
    """Weekly demand forecast with 80% bounds, by the method the forecast policy selects (G1)."""
    artifact = loaded.artifact
    meta = loaded.metadata

    history_weeks = len(observed_weekly_series(req.history, req.as_of)[1]) if req.history else 0
    if history_weeks < MIN_HISTORY_WEEKS:
        return _response(
            meta,
            req,
            [],
            [],
            status="insufficient_history",
            history_weeks=history_weeks,
            method="none",
            stratum=UNCLASSIFIED,
        )

    last_week_start, observed = observed_weekly_series(req.history, req.as_of)
    _, weekly_history = aggregate_daily_history_to_weekly(req.history, req.as_of)
    sku_level = float(np.mean(observed))
    horizon_weeks = max(1, math.ceil(req.horizon_days / 7))
    method, stratum = method_for(observed, artifact.get("forecast_policy"))

    # The path runs to the end of the protection period when a quantile is asked for (H1).
    protection_weeks = math.ceil((req.protection_days or req.horizon_days) / 7)
    path_weeks = max(horizon_weeks, protection_weeks) if req.service_level else horizon_weeks
    contribs: list[FeatureContribution] = []
    if method == MODEL_METHOD:
        preds, contribs = _model_path(
            artifact, weekly_history, last_week_start, path_weeks, sku_level, history_weeks
        )
    else:
        preds = BASELINES[method](observed, path_weeks)
    lead_time = _lead_time_out(req, observed, preds, stratum, artifact.get("lead_time_quantile"))
    preds = preds[:horizon_weeks]

    # The residual quantiles were measured on the training panel, whose average SKU sells
    # `default_sku_mean` a week; they are rescaled to this SKU's own weekly level.
    interval_scale = interval_scale_for(sku_level, float(artifact.get("default_sku_mean", 0.0)))
    points = _forecast_points(
        preds,
        last_week_start,
        interval_scale,
        float(artifact.get("residual_q10", -2.0)),
        float(artifact.get("residual_q90", 2.0)),
    )
    return _response(
        meta,
        req,
        points,
        contribs,
        status="ok" if history_weeks >= FULL_HISTORY_WEEKS else "low_history",
        history_weeks=history_weeks,
        method=method,
        stratum=stratum,
        lead_time=lead_time,
    )
