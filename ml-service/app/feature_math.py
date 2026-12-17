"""Canonical feature arithmetic shared bit-for-bit with backend/src/integrations/mlFeatureMath.js.

The backend computes anomaly and delay features at serving time; this module is the Python
definition of the same functions. Every step uses only IEEE-754 operations that are correctly
rounded in both languages (+, -, *, /, sqrt, floor) in the same order, so results are identical:

- sums are explicit left-to-right loops (Python 3.12+ ``sum()`` on floats is compensated and
  would differ from JavaScript's ``reduce``);
- squares are ``d * d`` rather than ``**`` (``pow`` is not guaranteed correctly rounded);
- rounding is ``floor(x * 10000 + 0.5) / 10000`` (half toward +inf), never ``round()`` or
  ``np.round`` (half-even) or JavaScript ``toFixed`` (half-up on the exact binary value).
"""

import math
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Final, TypedDict

import numpy as np
import numpy.typing as npt

SCALE: Final[float] = 10000.0
DEFAULT_SUPPLIER_ON_TIME_RATE: Final[float] = 0.85
CARRIER_RELIABILITY: Final[dict[str, float]] = {
    "SIM-EXPRESS": 0.91,
    "SIM-BACKUP-AIR": 0.91,
    "SIM-FREIGHT": 0.84,
}
DEFAULT_CARRIER_RELIABILITY: Final[float] = 0.78
PEAK_MONTHS: Final[frozenset[int]] = frozenset({10, 11, 12})
MIN_HISTORY: Final[int] = 3
EPOCH: Final[datetime] = datetime(1970, 1, 1, tzinfo=UTC)


class AnomalyFeatures(TypedDict):
    """Feature payload sent to /predict/inventory-anomaly (camelCase on the wire)."""

    absQty: float
    qtyToAvgRatio: float
    qtyZVsProduct: float
    isNegativeAdjustment: int
    hourOfDay: int
    unitCostRatio: float


def round4(value: float) -> float:
    """Round to 4 decimals, half toward +inf, identically to mlFeatureMath.js::round4."""
    return math.floor(value * SCALE + 0.5) / SCALE


def round_half_up_array(values: npt.NDArray[np.float64], decimals: int) -> npt.NDArray[np.float64]:
    """Element-wise round4 rule for training data, so training and serving round alike."""
    scale = 10.0**decimals
    return np.floor(np.asarray(values, dtype=np.float64) * scale + 0.5) / scale


def _mean(values: Sequence[float]) -> float:
    total = 0.0
    for v in values:
        total += v
    return total / len(values)


def _population_std(values: Sequence[float], mean: float) -> float:
    acc = 0.0
    for v in values:
        d = v - mean
        acc += d * d
    return math.sqrt(acc / len(values))


def anomaly_features(
    *,
    movement_type: str,
    quantity_delta: int,
    unit_cost_paise: int | None,
    created_at_ms: int,
    product_unit_cost_paise: int,
    reorder_point: int | None,
    prior_quantity_deltas: Sequence[int],
) -> AnomalyFeatures:
    """Features for one stock movement against its product's recent movement history."""
    abs_qty = float(abs(quantity_delta))
    mean_qty = max(10.0, float(reorder_point or 10) * 2.0)
    std_qty = max(4.0, mean_qty * 0.25)
    if len(prior_quantity_deltas) >= MIN_HISTORY:
        values = [float(abs(q)) for q in prior_quantity_deltas]
        mean_qty = max(1.0, _mean(values))
        std_qty = max(2.0, _population_std(values, mean_qty))
    cost = product_unit_cost_paise if unit_cost_paise is None else unit_cost_paise
    unit_cost_ratio = (
        round4(cost / product_unit_cost_paise) if product_unit_cost_paise > 0 else 1.0
    )
    hour = (EPOCH + timedelta(milliseconds=created_at_ms)).hour
    return {
        "absQty": abs_qty,
        "qtyToAvgRatio": round4(abs_qty / mean_qty),
        "qtyZVsProduct": round4((abs_qty - mean_qty) / std_qty),
        "isNegativeAdjustment": 1 if movement_type == "adjustment" and quantity_delta < 0 else 0,
        "hourOfDay": hour,
        "unitCostRatio": unit_cost_ratio,
    }


def supplier_on_time_rate(on_time_deliveries: int | None, total_deliveries: int | None) -> float:
    """Share of on-time deliveries, or the prior when the supplier has no history."""
    total = total_deliveries or 0
    if total <= 0:
        return DEFAULT_SUPPLIER_ON_TIME_RATE
    return round4((on_time_deliveries or 0) / total)


def carrier_reliability(carrier_code: str) -> float:
    """Static reliability prior per simulated carrier."""
    return CARRIER_RELIABILITY.get(carrier_code, DEFAULT_CARRIER_RELIABILITY)


def is_peak_month(created_at_ms: int) -> int:
    """1 when the shipment was created in October to December (UTC)."""
    month = (EPOCH + timedelta(milliseconds=created_at_ms)).month
    return 1 if month in PEAK_MONTHS else 0
