"""Exact-value tests for the two baseline models: the robust z-score detector and seasonal naive."""

import numpy as np
import pytest

from app.exceptions import DetectorNotFittedError
from app.models.robust_zscore import RobustZScoreAnomalyDetector
from app.models.seasonal_naive import SeasonalNaiveRegressor


def test_robust_zscore_fits_median_and_mad_per_feature() -> None:
    x = np.array([[1.0, 10.0], [2.0, 10.0], [3.0, 10.0], [4.0, 10.0], [100.0, 10.0]])
    det = RobustZScoreAnomalyDetector(threshold=3.5).fit(x)
    assert det.medians_ is not None and det.mads_ is not None
    assert det.medians_.tolist() == [3.0, 10.0]
    # column 0: |x - 3| = [2, 1, 0, 1, 97] -> MAD 1; column 1 is constant -> std 0 -> fallback 1.0
    assert det.mads_.tolist() == [1.0, 1.0]


def test_robust_zscore_uses_scaled_std_when_mad_is_zero() -> None:
    x = np.array([[5.0], [5.0], [5.0], [9.0]])
    det = RobustZScoreAnomalyDetector().fit(x)
    assert det.mads_ is not None
    assert det.mads_[0] == pytest.approx(np.std([5.0, 5.0, 5.0, 9.0]) * 0.6745)


def test_robust_zscore_scores_predicts_and_decides_with_the_threshold() -> None:
    x = np.array([[1.0], [2.0], [3.0], [4.0], [5.0]])
    det = RobustZScoreAnomalyDetector(threshold=2.0).fit(x)  # median 3, MAD 1
    probe = np.array([[3.0], [5.0], [6.0], [9.0]])
    z = det.modified_z_scores(probe)
    assert z.tolist() == pytest.approx([0.0, 1.349, 2.0235, 4.047])
    assert det.predict(probe).tolist() == [1, 1, -1, -1]
    assert det.decision_function(probe).tolist() == pytest.approx([2.0, 0.651, -0.0235, -2.047])


def test_robust_zscore_takes_the_maximum_across_features() -> None:
    x = np.array([[0.0, 0.0], [1.0, 2.0], [2.0, 4.0], [3.0, 6.0], [4.0, 8.0]])
    det = RobustZScoreAnomalyDetector().fit(x)  # medians [2, 4], MADs [1, 2]
    assert det.modified_z_scores(np.array([[2.0, 12.0]])).tolist() == pytest.approx([2.698])


def test_robust_zscore_point_exactly_at_threshold_is_normal() -> None:
    det = RobustZScoreAnomalyDetector(threshold=0.6745).fit(np.array([[0.0], [1.0], [2.0]]))
    assert det.predict(np.array([[2.0]])).tolist() == [1]


def test_robust_zscore_default_threshold_and_unfitted_error() -> None:
    det = RobustZScoreAnomalyDetector()
    assert det.threshold == 3.5
    with pytest.raises(DetectorNotFittedError):
        det.modified_z_scores(np.array([[1.0]]))


def test_seasonal_naive_predicts_the_lag_column_clipped_at_zero() -> None:
    model = SeasonalNaiveRegressor(lag_col_index=1).fit(np.zeros((3, 2)), [2.0, 4.0, 9.0])
    assert model.fallback_mean_ == 5.0
    preds = model.predict(np.array([[0.0, 7.0], [0.0, -3.0], [0.0, np.nan]]))
    assert preds.tolist() == [7.0, 0.0, 5.0]


def test_seasonal_naive_defaults() -> None:
    model = SeasonalNaiveRegressor()
    assert model.lag_col_index == 4
    assert model.fallback_mean_ == 0.0
    assert model.fit(np.zeros((0, 5)), []).fallback_mean_ == 0.0
    row = np.array([[9.0, 9.0, 9.0, 9.0, 6.0, 9.0]])
    assert model.predict(row).tolist() == [6.0]
