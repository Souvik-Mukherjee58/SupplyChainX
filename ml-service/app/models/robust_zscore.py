import numpy as np


class RobustZScoreAnomalyDetector:
    """MAD-based multivariate robust z-score baseline matching IsolationForest API."""

    def __init__(self, threshold: float = 3.5):
        self.threshold = float(threshold)
        self.medians_: np.ndarray | None = None
        self.mads_: np.ndarray | None = None

    def fit(self, X: np.ndarray, _y=None):
        arr = np.asarray(X, dtype=float)
        self.medians_ = np.median(arr, axis=0)
        abs_dev = np.abs(arr - self.medians_)
        mad = np.median(abs_dev, axis=0)
        std_fallback = np.std(arr, axis=0) * 0.6745
        self.mads_ = np.where(mad > 1e-6, mad, np.where(std_fallback > 1e-6, std_fallback, 1.0))
        return self

    def modified_z_scores(self, X: np.ndarray) -> np.ndarray:
        if self.medians_ is None or self.mads_ is None:
            raise RuntimeError("Detector must be fitted before scoring")
        arr = np.asarray(X, dtype=float)
        z = np.abs(0.6745 * (arr - self.medians_) / self.mads_)
        return np.max(z, axis=1)

    def decision_function(self, X: np.ndarray) -> np.ndarray:
        # Higher means more normal, lower/negative means anomalous (matches sklearn IsolationForest)
        return self.threshold - self.modified_z_scores(X)

    def predict(self, X: np.ndarray) -> np.ndarray:
        z_max = self.modified_z_scores(X)
        return np.where(z_max > self.threshold, -1, 1)

