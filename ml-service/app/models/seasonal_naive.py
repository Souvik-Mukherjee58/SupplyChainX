"""Seasonal naive regressor baseline using lag_4w with fallback mean."""

import numpy as np
import numpy.typing as npt


class SeasonalNaiveRegressor:
    """Weekly seasonal naive baseline predicting demand from lag_4w (or fallback mean)."""

    def __init__(self, lag_col_index: int = 4) -> None:
        self.lag_col_index = lag_col_index
        self.fallback_mean_ = 0.0

    def fit(
        self,
        _features: npt.ArrayLike,
        targets: npt.ArrayLike,
    ) -> "SeasonalNaiveRegressor":
        """Compute fallback mean demand from training targets."""
        target_arr = np.asarray(targets, dtype=float)
        self.fallback_mean_ = float(np.mean(target_arr)) if len(target_arr) > 0 else 0.0
        return self

    def predict(self, features: npt.ArrayLike) -> npt.NDArray[np.float64]:
        """Predict demand using the seasonal lag column clipped at non-negative."""
        arr = np.asarray(features, dtype=float)
        preds = arr[:, self.lag_col_index]
        result = np.where(np.isnan(preds), self.fallback_mean_, np.maximum(0.0, preds))
        return np.asarray(result, dtype=np.float64)
