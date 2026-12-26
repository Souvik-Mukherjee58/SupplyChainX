"""Overnight-7 E3: the calendar the model learned from one retailer does not dominate a tenant
with too little history of its own; a tenant with enough history keeps it (ADR-053)."""

from datetime import date, timedelta
from typing import Any

import numpy as np
import numpy.typing as npt
import pytest

from app.calendar_shrinkage import (
    DEFAULT_POLICY,
    calendar_neutral_rows,
    calendar_weight,
    shrunk_prediction,
)
from app.demand_forecast import run_demand_forecast
from app.model_runtime import LoadedModel
from app.schemas import ForecastRequest, HistoryPoint
from scripts.forecast_backtest import ML_ROOT, load_active_model

AS_OF = date(2026, 12, 26)  # the first forecast week starts 2026-12-21: ISO week 52
LAST_COMPLETE_WEEK = date(2026, 12, 14)
NO_SHRINKAGE = {"start_weeks": -1.0, "full_weeks": 0.0}


def _model(calendar: dict[str, float] | None = None) -> LoadedModel:
    """The active model with no forecast policy (the model forecasts every SKU)."""
    loaded = load_active_model(ML_ROOT / "registry")
    artifact = {k: v for k, v in loaded.artifact.items() if k != "forecast_policy"}
    if calendar is not None:
        artifact["calendar_shrinkage"] = calendar
    return LoadedModel(artifact=artifact, metadata=loaded.metadata)


def _history(weeks: int, dip_last_year: bool = False) -> list[HistoryPoint]:
    """3 a week for ``weeks`` weeks; with a dip, ISO weeks 51-52 of 2025 sold nothing."""
    points = []
    for i in range(weeks):
        week = LAST_COMPLETE_WEEK - timedelta(weeks=weeks - 1 - i)
        dip = dip_last_year and week.year == 2025 and week.isocalendar().week in (51, 52)
        points.append(HistoryPoint(date=week, quantity=0 if dip else 3))
    return points


def _forecast(model: LoadedModel, weeks: int, dip_last_year: bool = False) -> list[float]:
    req = ForecastRequest(
        sku="S", horizon_days=14, history=_history(weeks, dip_last_year), as_of=AS_OF
    )
    resp = run_demand_forecast(model, req)
    assert resp.forecast[0].date == date(2026, 12, 21)
    return [p.predicted_qty for p in resp.forecast]


def test_a_low_history_series_in_week_52_is_not_pulled_to_about_zero() -> None:
    # Before E3 the learned week-52 effect forecast 0.01 for a product selling 3 a week.
    assert _forecast(_model(NO_SHRINKAGE), 7)[0] < 0.1
    first, second = _forecast(_model(), 7)
    assert first >= 1.0
    assert second >= 1.0


def test_the_explanation_shows_the_shrunk_calendar_effect() -> None:
    req = ForecastRequest(sku="S", horizon_days=14, history=_history(7), as_of=AS_OF)
    contribs = {
        c.feature: c.contribution for c in run_demand_forecast(_model(), req).feature_contributions
    }
    before = {
        c.feature: c.contribution
        for c in run_demand_forecast(_model(NO_SHRINKAGE), req).feature_contributions
    }
    assert before["week_of_year"] < -1.0
    assert contribs["week_of_year"] == pytest.approx(before["week_of_year"] * 7 / 26, abs=0.01)
    assert contribs["lag_1w"] == before["lag_1w"]


def test_a_series_with_26_plus_weeks_of_history_keeps_the_full_calendar_effect() -> None:
    # 60 weeks: last year's weeks 51-52 sold nothing. The calendar keeps its full effect.
    kept = _forecast(_model(), 60, dip_last_year=True)
    assert kept == _forecast(_model(NO_SHRINKAGE), 60, dip_last_year=True)
    neutral = _forecast(_model({"start_weeks": 1000.0, "full_weeks": 1001.0}), 60, True)
    assert kept[0] < 0.5 * neutral[0]


@pytest.mark.parametrize(
    ("weeks", "expected"),
    [(0, 0.0), (1, 1 / 26), (7, 7 / 26), (13, 0.5), (25, 25 / 26), (26, 1.0), (104, 1.0)],
)
def test_calendar_weight_ramps_over_the_first_26_weeks(weeks: int, expected: float) -> None:
    assert DEFAULT_POLICY == {"start_weeks": 0.0, "full_weeks": 26.0}
    assert calendar_weight(weeks) == pytest.approx(expected)


def test_calendar_weight_with_a_policy() -> None:
    policy = {"start_weeks": 8, "full_weeks": 52}
    assert calendar_weight(8, policy) == 0.0
    assert calendar_weight(30, policy) == pytest.approx(0.5)
    assert calendar_weight(52, policy) == 1.0
    assert calendar_weight(0, NO_SHRINKAGE) == 1.0


class _SumEstimator:
    """Predicts the sum of each row: enough to check which rows are predicted."""

    def predict(self, rows: npt.NDArray[np.float64]) -> npt.NDArray[np.float64]:
        return np.asarray(rows, dtype=np.float64).sum(axis=1)


def test_calendar_neutral_rows_cover_every_week_with_its_month() -> None:
    row = np.array([[52.0, 12.0, 5.0]])
    rows = calendar_neutral_rows(row, ["week_of_year", "month", "lag_1w"], 2026)
    assert rows.shape == (52, 3)
    assert rows[:, 0].tolist() == [float(w) for w in range(1, 53)]
    assert rows[0, 1] == 12.0  # ISO week 1 of 2026 starts on 2025-12-29
    assert rows[1, 1] == 1.0
    assert rows[51, 1] == 12.0
    assert set(rows[:, 2].tolist()) == {5.0}
    without_month = calendar_neutral_rows(np.array([[3.0, 5.0]]), ["week_of_year", "lag_1w"], 2026)
    assert without_month[:, 0].tolist() == [float(w) for w in range(1, 53)]


def _shrunk(row: list[float], cols: list[str], weight: float, log: bool = False) -> float:
    est: Any = _SumEstimator()
    shrunk, full = shrunk_prediction(est, np.array([row]), cols, log, weight, date(2026, 12, 21))
    raw = float(sum(row))
    assert full == pytest.approx(max(0.0, float(np.expm1(raw)) if log else raw))
    if weight >= 1.0:
        assert shrunk == full
    return shrunk


def test_shrunk_prediction_blends_toward_the_calendar_neutral_prediction() -> None:
    cols = ["week_of_year", "lag_1w"]
    neutral = float(np.mean([w + 10.0 for w in range(1, 53)]))  # 36.5
    assert _shrunk([52.0, 10.0], cols, 1.0) == 62.0
    assert _shrunk([52.0, 10.0], cols, 0.0) == pytest.approx(neutral)
    assert _shrunk([52.0, 10.0], cols, 0.25) == pytest.approx(neutral + 0.25 * (62.0 - neutral))
    assert _shrunk([1.0, 1.0], ["lag_1w", "lag_2w"], 0.0) == 2.0  # no calendar feature
    assert _shrunk([-5.0, -100.0], cols, 1.0) == 0.0  # never negative
    assert _shrunk([0.0, np.log1p(4.0)], ["lag_2w", "lag_1w"], 0.0, log=True) == pytest.approx(4.0)
