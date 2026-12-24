"""H1: the lead-time demand quantile: each method, part weeks, the policy, and the API response."""

from datetime import date, timedelta
from statistics import NormalDist
from typing import Any

import numpy as np
import pytest

from app.exceptions import RegistryIntegrityError
from app.inference import run_demand_forecast
from app.lead_time_quantile import (
    FORECAST_ERROR,
    MARKOV_BOOTSTRAP,
    NORMAL,
    error_quantile,
    lead_time_demand,
    markov_bootstrap_quantile,
    method_for_stratum,
    normal_quantile,
)
from app.model_runtime import LoadedModel
from app.schemas import ForecastRequest, HistoryPoint
from scripts.forecast_backtest import ML_ROOT, load_active_model

TABLE: dict[str, Any] = {
    "levels": [0.5, 0.9, 0.95],
    "h_max": 2,
    "errors": {"medium": {"1": [0.0, 0.4, 0.6], "2": [0.0, 0.3, 0.5]}},
}


def _policy(method: str) -> dict[str, Any]:
    return {"strata": {"medium": {"method": method}}, "table": TABLE}


def test_normal_quantile_is_mean_plus_z_sd_scaled_to_the_period() -> None:
    weekly = [8.0, 12.0] * 10
    sd = float(np.std(weekly, ddof=1))
    expected = 10.0 * 4 + NormalDist().inv_cdf(0.95) * sd * 2
    assert normal_quantile(weekly, 4, 0.95) == pytest.approx(expected)
    assert normal_quantile([], 4, 0.95) == 0.0


def test_markov_bootstrap_models_zero_weeks() -> None:
    # Demand in one week of four, always 10 units, last seen two weeks ago: one week of cover
    # needs 10 at most, and the median of a week is zero, not the 2.5-a-week average.
    weekly = [10.0, 0.0, 0.0, 0.0] * 13
    assert markov_bootstrap_quantile(weekly, 1, 0.5) == 0.0
    assert markov_bootstrap_quantile(weekly, 1, 0.95) == 10.0
    assert markov_bootstrap_quantile(weekly, 4, 0.95) % 10 == 0
    assert markov_bootstrap_quantile([0.0] * 20, 3, 0.95) == 0.0
    # Right after a demand week the pattern never repeats the next week.
    assert markov_bootstrap_quantile([0.0, 0.0, 0.0, 10.0] * 13, 1, 0.95) == 0.0


def test_markov_bootstrap_is_repeatable() -> None:
    weekly = [0.0, 3.0, 0.0, 0.0, 7.0, 1.0, 0.0, 4.0] * 6
    assert markov_bootstrap_quantile(weekly, 3, 0.9) == markov_bootstrap_quantile(weekly, 3, 0.9)


def test_error_quantile_interpolates_levels_and_caps_the_period() -> None:
    assert error_quantile(TABLE, "medium", 1, 0.95) == pytest.approx(0.6)
    assert error_quantile(TABLE, "medium", 1, 0.925) == pytest.approx(0.5)
    assert error_quantile(TABLE, "medium", 9, 0.95) == pytest.approx(0.5)


def test_forecast_error_adds_the_error_quantile_at_the_skus_level() -> None:
    weekly = [10.0] * 20
    result = lead_time_demand(
        weekly=weekly,
        point_sum=lambda weeks: 8.0 * weeks,
        protection_weeks=2,
        service_level=0.95,
        stratum="medium",
        policy=_policy(FORECAST_ERROR),
    )
    # 16 forecast + 0.5 * level 10 * 2 weeks.
    assert (result.method, result.mean, result.quantile) == (FORECAST_ERROR, 16.0, 26.0)


def test_part_weeks_interpolate_between_whole_weeks() -> None:
    weekly = [10.0] * 20
    result = lead_time_demand(
        weekly=weekly,
        point_sum=lambda weeks: 8.0 * weeks,
        protection_weeks=1.5,
        service_level=0.95,
        stratum="medium",
        policy=_policy(FORECAST_ERROR),
    )
    # Halfway between one week (8 + 6 = 14) and two (26).
    assert result.quantile == pytest.approx(20.0)
    assert result.mean == pytest.approx(12.0)


def test_a_stratum_without_an_error_table_uses_the_normal_rule() -> None:
    result = lead_time_demand(
        weekly=[5.0, 7.0] * 10,
        point_sum=lambda weeks: 6.0 * weeks,
        protection_weeks=2,
        service_level=0.95,
        stratum="fast",
        policy={"strata": {"fast": {"method": FORECAST_ERROR}}, "table": TABLE},
    )
    assert result.method == NORMAL


def test_method_for_stratum() -> None:
    assert method_for_stratum(None, "slow") == NORMAL
    assert method_for_stratum(_policy(MARKOV_BOOTSTRAP), "medium") == MARKOV_BOOTSTRAP
    with pytest.raises(RegistryIntegrityError):
        method_for_stratum(_policy("guess"), "medium")


def _request(weekly: list[float], **extra: Any) -> ForecastRequest:
    start = date(2026, 1, 5)
    points = [
        HistoryPoint(date=start + timedelta(weeks=i), quantity=round(q))
        for i, q in enumerate(weekly)
    ]
    return ForecastRequest(sku="SKU-Q", horizon_days=14, history=points, **extra)


def _active() -> LoadedModel:
    return load_active_model(ML_ROOT / "registry")


def test_forecast_response_carries_the_quantile_when_a_service_level_is_given() -> None:
    weekly = [0.0, 0.0, 9.0, 0.0, 0.0, 0.0, 12.0, 0.0, 0.0, 10.0] * 3
    resp = run_demand_forecast(_active(), _request(weekly, service_level=0.95, protection_days=21))
    ltd = resp.lead_time_demand
    assert ltd is not None
    assert resp.stratum == "intermittent"
    assert (ltd.method, ltd.service_level, ltd.protection_days) == (MARKOV_BOOTSTRAP, 0.95, 21)
    assert ltd.quantile >= ltd.mean
    # The point forecast keeps the requested horizon; the quantile covers the protection period.
    assert len(resp.forecast) == 2


def test_forecast_response_is_unchanged_without_a_service_level() -> None:
    resp = run_demand_forecast(_active(), _request([30.0, 32.0, 28.0, 31.0] * 3))
    assert resp.lead_time_demand is None
    assert len(resp.forecast) == 2


def test_no_quantile_without_enough_history() -> None:
    resp = run_demand_forecast(_active(), _request([5.0], service_level=0.95))
    assert resp.status == "insufficient_history"
    assert resp.lead_time_demand is None


def test_service_level_outside_the_supported_range_is_rejected() -> None:
    with pytest.raises(ValueError):
        _request([5.0] * 4, service_level=0.999)
