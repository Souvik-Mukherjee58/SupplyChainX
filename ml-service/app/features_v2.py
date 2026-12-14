"""Pure feature vectorization helpers for Phase 2 ML v2 models."""

from typing import Any, Final

import numpy as np
import numpy.typing as npt

DELAY_FEATURE_COLUMNS: Final[tuple[str, ...]] = (
    "lead_time_days",
    "distance_km",
    "carrier_reliability",
    "supplier_on_time_rate",
    "order_qty",
    "order_value_paise",
    "is_peak_season",
    "weather_risk_score",
)

ANOMALY_FEATURE_COLUMNS: Final[tuple[str, ...]] = (
    "abs_qty",
    "qty_to_avg_ratio",
    "qty_z_vs_product",
    "is_negative_adjustment",
    "hour_of_day",
    "unit_cost_ratio",
)


def delay_payload_to_vector(payload: dict[str, Any]) -> npt.NDArray[np.float64]:
    """Convert a delivery delay payload dict into a 1xN float64 feature array."""
    return np.array([[float(payload[col]) for col in DELAY_FEATURE_COLUMNS]], dtype=np.float64)


def anomaly_payload_to_vector(payload: dict[str, Any]) -> npt.NDArray[np.float64]:
    """Convert an anomaly detection payload dict into a 1xN float64 feature array."""
    return np.array([[float(payload[col]) for col in ANOMALY_FEATURE_COLUMNS]], dtype=np.float64)
