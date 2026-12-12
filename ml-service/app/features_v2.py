from typing import Any
import numpy as np

DELAY_FEATURE_COLUMNS = [
    "lead_time_days",
    "distance_km",
    "carrier_reliability",
    "supplier_on_time_rate",
    "order_qty",
    "order_value_paise",
    "is_peak_season",
    "weather_risk_score",
]

ANOMALY_FEATURE_COLUMNS = [
    "abs_qty",
    "qty_to_avg_ratio",
    "qty_z_vs_product",
    "is_negative_adjustment",
    "hour_of_day",
    "unit_cost_ratio",
]


def delay_payload_to_vector(payload: dict[str, Any]) -> np.ndarray:
    return np.array([[float(payload[col]) for col in DELAY_FEATURE_COLUMNS]], dtype=float)


def anomaly_payload_to_vector(payload: dict[str, Any]) -> np.ndarray:
    return np.array([[float(payload[col]) for col in ANOMALY_FEATURE_COLUMNS]], dtype=float)

