"""Property tests for feature builders and validation-split threshold selection."""

from datetime import date, timedelta

import numpy as np
import pandas as pd
import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from app.exceptions import EmptyForecastHistoryError
from app.explain import aggregate_daily_history_to_weekly
from app.features import FEATURE_COLUMNS, build_forecast_features
from app.features_v2 import (
    ANOMALY_FEATURE_COLUMNS,
    DELAY_FEATURE_COLUMNS,
    anomaly_payload_to_vector,
    delay_payload_to_vector,
)
from app.models.robust_zscore import RobustZScoreAnomalyDetector
from app.schemas import HistoryPoint
from scripts.anomaly_selection import evaluate_anomaly_detector, select_best_zscore_threshold

finite = st.floats(min_value=-1e6, max_value=1e6, allow_nan=False, allow_infinity=False)


@given(st.lists(finite, min_size=len(DELAY_FEATURE_COLUMNS), max_size=len(DELAY_FEATURE_COLUMNS)))
def test_delay_vector_preserves_column_order_and_shape(values: list[float]) -> None:
    payload = dict(zip(DELAY_FEATURE_COLUMNS, values, strict=True))
    vector = delay_payload_to_vector({**payload, "unrelated": 99.0})
    assert vector.shape == (1, len(DELAY_FEATURE_COLUMNS))
    assert vector.dtype == np.float64
    assert vector[0].tolist() == [float(v) for v in values]


@given(st.lists(finite, min_size=len(ANOMALY_FEATURE_COLUMNS), max_size=len(ANOMALY_FEATURE_COLUMNS)))
def test_anomaly_vector_preserves_column_order_and_shape(values: list[float]) -> None:
    payload = dict(zip(ANOMALY_FEATURE_COLUMNS, values, strict=True))
    vector = anomaly_payload_to_vector(payload)
    assert vector.shape == (1, len(ANOMALY_FEATURE_COLUMNS))
    assert vector[0].tolist() == [float(v) for v in values]


@settings(max_examples=40, deadline=None)
@given(
    weekly=st.lists(st.integers(min_value=0, max_value=500), min_size=9, max_size=30),
    start_offset=st.integers(min_value=0, max_value=400),
)
def test_forecast_features_are_strictly_causal_lags(weekly: list[int], start_offset: int) -> None:
    start = pd.Timestamp(date(2020, 1, 6) + timedelta(weeks=start_offset))
    panel = pd.DataFrame(
        {
            "StockCode": ["SKU1"] * len(weekly),
            "week_start": [start + pd.Timedelta(weeks=i) for i in range(len(weekly))],
            "Quantity": [float(q) for q in weekly],
        }
    )
    feats = build_forecast_features(panel)
    # The first 8 weeks cannot have a full lag_8w / rolling_mean_8w window.
    assert len(feats) == len(weekly) - 8
    assert not feats[list(FEATURE_COLUMNS)].isna().any().any()
    for row_idx, row in feats.iterrows():
        source_idx = int(row_idx) + 8
        assert row["lag_1w"] == weekly[source_idx - 1]
        assert row["lag_4w"] == weekly[source_idx - 4]
        assert row["lag_8w"] == weekly[source_idx - 8]
        assert np.isclose(row["rolling_mean_4w"], np.mean(weekly[source_idx - 4 : source_idx]))
        assert np.isclose(row["rolling_mean_8w"], np.mean(weekly[source_idx - 8 : source_idx]))
        assert row["Quantity"] == weekly[source_idx]


@given(
    points=st.lists(
        st.tuples(st.integers(min_value=0, max_value=200), st.integers(min_value=0, max_value=1000)),
        min_size=1,
        max_size=60,
    ),
)
def test_weekly_aggregation_preserves_total_demand(points: list[tuple[int, int]]) -> None:
    base = date(2025, 1, 6)
    history = [HistoryPoint(date=base + timedelta(days=d), quantity=q) for d, q in points]
    last_week, series = aggregate_daily_history_to_weekly(history)
    assert last_week.weekday() == 0
    assert len(series) >= 8
    observed_weeks = ((max(d for d, _ in points) // 7) - (min(d for d, _ in points) // 7)) + 1
    padding = max(0, 8 - observed_weeks)
    assert np.isclose(sum(series[padding:]), sum(q for _, q in points))
    assert all(v >= 0 for v in series)


def test_weekly_aggregation_of_empty_history_is_refused() -> None:
    # Padding an empty history with the training set's average SKU is what made unseen SKUs look
    # like average sellers; inference now reports insufficient_history instead.
    with pytest.raises(EmptyForecastHistoryError):
        aggregate_daily_history_to_weekly([])


@settings(max_examples=30, deadline=None)
@given(
    data=st.data(),
    n_train=st.integers(min_value=20, max_value=60),
    n_val=st.integers(min_value=10, max_value=40),
)
def test_zscore_threshold_selection_returns_best_validation_candidate(
    data: st.DataObject, n_train: int, n_val: int
) -> None:
    rng = np.random.default_rng(data.draw(st.integers(min_value=0, max_value=10_000)))
    x_train = rng.normal(0, 1, size=(n_train, 3))
    x_val = rng.normal(0, 1, size=(n_val, 3))
    spikes = rng.random(n_val) < 0.2
    x_val[spikes] += rng.uniform(3, 8, size=(int(spikes.sum()), 3))
    y_val = spikes.astype(int)
    candidates = (2.0, 2.5, 3.0, 3.5, 4.0)

    best, model, metrics = select_best_zscore_threshold(x_train, x_val, y_val, candidates)

    assert best in candidates
    assert model.threshold == best
    every = [
        evaluate_anomaly_detector(RobustZScoreAnomalyDetector(threshold=t).fit(x_train), x_val, y_val)
        for t in candidates
    ]
    best_key = max((m["f1"], m["precision"]) for m in every)
    assert (metrics["f1"], metrics["precision"]) == best_key
    # Ties keep the earliest (lowest) candidate, so selection is deterministic.
    first_best = next(t for t, m in zip(candidates, every, strict=True) if (m["f1"], m["precision"]) == best_key)
    assert best == first_best


@given(
    data=st.data(),
    low=st.floats(min_value=0.5, max_value=4.0),
    delta=st.floats(min_value=0.0, max_value=4.0),
)
def test_higher_zscore_threshold_flags_a_subset(data: st.DataObject, low: float, delta: float) -> None:
    rng = np.random.default_rng(data.draw(st.integers(min_value=0, max_value=10_000)))
    x_train = rng.normal(0, 1, size=(30, 2))
    x_test = rng.normal(0, 3, size=(25, 2))
    strict = RobustZScoreAnomalyDetector(threshold=low + delta).fit(x_train).predict(x_test) == -1
    loose = RobustZScoreAnomalyDetector(threshold=low).fit(x_train).predict(x_test) == -1
    assert not np.any(strict & ~loose)
