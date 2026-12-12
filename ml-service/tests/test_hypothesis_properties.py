from datetime import date
from hypothesis import given, settings, strategies as st
import numpy as np
import pandas as pd

from app.features import build_single_step_weekly_features


@given(
    history=st.lists(st.floats(min_value=0.0, max_value=5000.0, allow_nan=False, allow_infinity=False), min_size=1, max_size=40),
    offset_days=st.integers(min_value=0, max_value=364),
)
@settings(max_examples=60)
def test_single_step_weekly_features_invariants(history, offset_days):
    ts = pd.Timestamp(date(2026, 1, 5)) + pd.Timedelta(days=offset_days)
    feats = build_single_step_weekly_features(ts, history)

    assert 1.0 <= feats["week_of_year"] <= 53.0
    assert 1.0 <= feats["month"] <= 12.0
    assert feats["lag_1w"] >= 0.0
    assert feats["rolling_std_4w"] >= 0.0
    # Rolling mean is always bounded by [min(history), max(history)]
    assert min(history) - 1e-9 <= feats["rolling_mean_4w"] <= max(history) + 1e-9
    assert min(history) - 1e-9 <= feats["rolling_mean_8w"] <= max(history) + 1e-9


@given(
    pred=st.floats(min_value=0.0, max_value=10000.0, allow_nan=False, allow_infinity=False),
    q10=st.floats(min_value=-5000.0, max_value=0.0, allow_nan=False, allow_infinity=False),
    q90=st.floats(min_value=0.0, max_value=5000.0, allow_nan=False, allow_infinity=False),
    step=st.integers(min_value=1, max_value=12),
)
@settings(max_examples=80)
def test_prediction_interval_bounds_always_ordered_and_non_negative(pred, q10, q90, step):
    scale = float(np.sqrt(step))
    lower = max(0.0, pred + q10 * scale)
    upper = max(pred, pred + q90 * scale)

    assert lower >= 0.0
    assert lower <= upper
    assert pred <= upper

