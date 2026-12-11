import numpy as np


class SeasonalNaiveRegressor:
    """Weekly seasonal naive baseline predicting demand from lag_4w (or fallback mean)."""

    def __init__(self, lag_col_index: int = 4):
        self.lag_col_index = lag_col_index
        self.fallback_mean_ = 0.0

    def fit(self, X, y):
        self.fallback_mean_ = float(np.mean(y)) if len(y) > 0 else 0.0
        return self

    def predict(self, X):
        arr = np.asarray(X, dtype=float)
        preds = arr[:, self.lag_col_index]
        return np.where(np.isnan(preds), self.fallback_mean_, np.maximum(0.0, preds))
