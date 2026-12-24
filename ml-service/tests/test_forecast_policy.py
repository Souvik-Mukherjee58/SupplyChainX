"""G1: the forecast policy's baselines, stratum classification, and how inference applies it."""

from datetime import date, timedelta
from typing import Any

import pytest

from app.exceptions import RegistryIntegrityError
from app.forecast_policy import (
    UNCLASSIFIED,
    classify_stratum,
    croston,
    method_for,
    moving_average_8w,
    sba,
    seasonal_naive_4w,
)
from app.inference import run_demand_forecast
from app.model_runtime import LoadedModel
from app.schemas import ForecastRequest, HistoryPoint
from scripts.forecast_backtest import ML_ROOT, load_active_model

POLICY: dict[str, Any] = {
    "adi_intermittent": 1.32,
    "level_cuts": [10.0, 50.0],
    "strata": {
        "slow": {"method": "moving_average_8w"},
        "medium": {"method": "model"},
        "fast": {"method": "model"},
        "intermittent": {"method": "sba"},
    },
}


def test_baselines() -> None:
    hist = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0]
    assert moving_average_8w(hist, 2) == [6.5, 6.5]
    assert seasonal_naive_4w(hist, 6) == [7.0, 8.0, 9.0, 10.0, 7.0, 8.0]
    assert moving_average_8w([], 3) == [0.0, 0.0, 0.0]
    assert croston([0.0, 0.0, 0.0], 2) == [0.0, 0.0]


def test_croston_and_sba_on_regular_intermittent_demand() -> None:
    # 10 units every 2 weeks: size 10, interval 2, rate 5 a week.
    hist = [0.0, 10.0] * 20
    assert croston(hist, 1)[0] == pytest.approx(5.0, rel=1e-6)
    assert sba(hist, 1)[0] == pytest.approx(5.0 * 0.95, rel=1e-6)


@pytest.mark.parametrize(
    ("weekly", "expected"),
    [
        ([0.0, 0.0, 5.0, 0.0, 0.0, 6.0], "intermittent"),
        ([5.0] * 10, "slow"),
        ([10.0] * 10, "slow"),
        ([30.0] * 10, "medium"),
        ([80.0] * 10, "fast"),
    ],
)
def test_classify_stratum(weekly: list[float], expected: str) -> None:
    assert classify_stratum(weekly, POLICY) == expected


def test_no_policy_means_the_model_unclassified() -> None:
    assert method_for([5.0] * 10, None) == ("model", UNCLASSIFIED)


def test_an_unknown_policy_method_is_a_registry_integrity_error() -> None:
    bad = {**POLICY, "strata": {**POLICY["strata"], "slow": {"method": "magic"}}}
    with pytest.raises(RegistryIntegrityError):
        method_for([5.0] * 10, bad)


def _request(weekly: list[float]) -> ForecastRequest:
    start = date(2026, 1, 5)
    points = [
        HistoryPoint(date=start + timedelta(weeks=i), quantity=round(q))
        for i, q in enumerate(weekly)
    ]
    return ForecastRequest(sku="SKU-P", horizon_days=14, history=points)


def _with_policy(policy: dict[str, Any] | None) -> LoadedModel:
    loaded = load_active_model(ML_ROOT / "registry")
    artifact = {k: v for k, v in loaded.artifact.items() if k != "forecast_policy"}
    if policy is not None:
        artifact["forecast_policy"] = policy
    return LoadedModel(artifact=artifact, metadata=loaded.metadata)


def test_inference_uses_the_baseline_the_policy_selects() -> None:
    weekly = [4.0, 6.0, 5.0, 5.0, 4.0, 6.0, 5.0, 5.0, 5.0, 5.0]
    resp = run_demand_forecast(_with_policy(POLICY), _request(weekly))
    assert (resp.method, resp.stratum) == ("moving_average_8w", "slow")
    assert [p.predicted_qty for p in resp.forecast] == [5.0, 5.0]
    assert resp.total_predicted_qty == 10.0
    assert resp.feature_contributions == []


def test_inference_uses_the_model_where_the_policy_says_so() -> None:
    weekly = [30.0, 32.0, 28.0, 31.0, 29.0, 30.0, 33.0, 27.0, 30.0, 30.0]
    resp = run_demand_forecast(_with_policy(POLICY), _request(weekly))
    assert (resp.method, resp.stratum) == ("model", "medium")
    assert resp.feature_contributions


def test_without_a_policy_the_model_forecasts_and_says_so() -> None:
    weekly = [30.0, 32.0, 28.0, 31.0, 29.0, 30.0, 33.0, 27.0, 30.0, 30.0]
    resp = run_demand_forecast(_with_policy(None), _request(weekly))
    assert (resp.method, resp.stratum) == ("model", UNCLASSIFIED)


def test_too_little_history_says_no_method() -> None:
    resp = run_demand_forecast(_with_policy(POLICY), _request([5.0]))
    assert (resp.status, resp.method, resp.stratum) == (
        "insufficient_history",
        "none",
        UNCLASSIFIED,
    )
