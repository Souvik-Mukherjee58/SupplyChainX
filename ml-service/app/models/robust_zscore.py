"""MAD-based multivariate robust z-score anomaly detector baseline."""

import numpy as np
import numpy.typing as npt

from app.exceptions import DetectorNotFittedError


class RobustZScoreAnomalyDetector:
    """MAD-based multivariate robust z-score baseline matching IsolationForest API."""

    def __init__(self, threshold: float = 3.5) -> None:
        self.threshold = float(threshold)
        self.medians_: npt.NDArray[np.float64] | None = None
        self.mads_: npt.NDArray[np.float64] | None = None

    def fit(
        self,
        features: npt.ArrayLike,
        _targets: npt.ArrayLike | None = None,
    ) -> "RobustZScoreAnomalyDetector":
        """Fit per-feature medians and median absolute deviations."""
        arr = np.asarray(features, dtype=float)
        self.medians_ = np.asarray(np.median(arr, axis=0), dtype=np.float64)
        abs_dev = np.abs(arr - self.medians_)
        mad = np.median(abs_dev, axis=0)
        std_fallback = np.std(arr, axis=0) * 0.6745
        mads = np.where(mad > 1e-6, mad, np.where(std_fallback > 1e-6, std_fallback, 1.0))
        self.mads_ = np.asarray(mads, dtype=np.float64)
        return self

    def modified_z_scores(self, features: npt.ArrayLike) -> npt.NDArray[np.float64]:
        """Compute maximum modified z-score across features per observation."""
        if self.medians_ is None or self.mads_ is None:
            raise DetectorNotFittedError.unfitted()
        arr = np.asarray(features, dtype=float)
        z_scores = np.abs(0.6745 * (arr - self.medians_) / self.mads_)
        return np.asarray(np.max(z_scores, axis=1), dtype=np.float64)

    def decision_function(self, features: npt.ArrayLike) -> npt.NDArray[np.float64]:
        """Return signed normality score matching sklearn IsolationForest."""
        return np.asarray(self.threshold - self.modified_z_scores(features), dtype=np.float64)

    def predict(self, features: npt.ArrayLike) -> npt.NDArray[np.int64]:
        """Return -1 for anomalous samples and 1 for normal samples."""
        z_max = self.modified_z_scores(features)
        return np.asarray(np.where(z_max > self.threshold, -1, 1), dtype=np.int64)
