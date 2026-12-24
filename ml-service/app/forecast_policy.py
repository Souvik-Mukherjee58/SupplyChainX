"""Per-stratum forecast policy (G1): which method forecasts a SKU, decided by its demand pattern.

The policy is learned by ``scripts/forecast_backtest.py`` and stored in the demand_forecast
artifact under ``forecast_policy``. At inference the SKU's observed weekly series is classified
as intermittent, slow, medium or fast with the thresholds learned on training data, and the
policy names the method for that stratum: the model, or one of the baselines below.
"""

from collections.abc import Callable, Mapping
from typing import Any, Final

import numpy as np

from app.exceptions import RegistryIntegrityError

STRATA: Final[tuple[str, ...]] = ("slow", "medium", "fast", "intermittent")
MODEL_METHOD: Final[str] = "model"
UNCLASSIFIED: Final[str] = "unclassified"
CROSTON_ALPHA: Final[float] = 0.1

WeeklyMethod = Callable[[list[float], int], list[float]]


class UnknownPolicyMethodError(RegistryIntegrityError):
    """A forecast policy in a verified artifact names a method this service does not have."""

    @classmethod
    def for_method(cls, method: str) -> "UnknownPolicyMethodError":
        """Construct the error for one unknown method name."""
        return cls(
            f"Forecast policy names unknown method {method}",
            details={"model": "demand_forecast", "method": method},
        )


def seasonal_naive_4w(history: list[float], horizon: int) -> list[float]:
    """Repeat the last 4 weeks (the training baseline uses a 4-week lag)."""
    if not history:
        return [0.0] * horizon
    season = history[-4:] if len(history) >= 4 else [float(np.mean(history))] * 4
    return [float(season[i % len(season)]) for i in range(horizon)]


def moving_average_8w(history: list[float], horizon: int) -> list[float]:
    """Flat forecast at the mean of the last 8 weeks."""
    if not history:
        return [0.0] * horizon
    return [float(np.mean(history[-8:]))] * horizon


def _croston_rate(history: list[float], alpha: float) -> float:
    """Croston's demand rate: smoothed demand size over smoothed interval between demands."""
    demands = [(i, q) for i, q in enumerate(history) if q > 0]
    if not demands:
        return 0.0
    size = demands[0][1]
    interval = float(demands[0][0] + 1)
    for (prev_i, _), (i, q) in zip(demands, demands[1:], strict=False):
        size += alpha * (q - size)
        interval += alpha * ((i - prev_i) - interval)
    return size / interval if interval > 0 else 0.0


def croston(history: list[float], horizon: int) -> list[float]:
    """Croston's method for intermittent demand: a flat per-week rate."""
    return [_croston_rate(history, CROSTON_ALPHA)] * horizon


def sba(history: list[float], horizon: int) -> list[float]:
    """Syntetos-Boylan approximation: Croston debiased by (1 - alpha / 2)."""
    rate = _croston_rate(history, CROSTON_ALPHA) * (1 - CROSTON_ALPHA / 2)
    return [rate] * horizon


BASELINES: Final[Mapping[str, WeeklyMethod]] = {
    "seasonal_naive_4w": seasonal_naive_4w,
    "moving_average_8w": moving_average_8w,
    "croston": croston,
    "sba": sba,
}
POLICY_METHODS: Final[tuple[str, ...]] = (MODEL_METHOD, *BASELINES)


def classify_stratum(weekly: list[float], policy: Mapping[str, Any]) -> str:
    """Stratum of a weekly series (from its first observed week) under the policy's thresholds."""
    nonzero = sum(1 for q in weekly if q > 0)
    adi = len(weekly) / max(nonzero, 1)
    if adi > float(policy["adi_intermittent"]):
        return "intermittent"
    level = float(np.mean(weekly)) if weekly else 0.0
    slow_max, medium_max = (float(v) for v in policy["level_cuts"])
    if level <= slow_max:
        return "slow"
    return "medium" if level <= medium_max else "fast"


def method_for(weekly: list[float], policy: Mapping[str, Any] | None) -> tuple[str, str]:
    """(method, stratum) for a series; the model, unclassified, when there is no policy."""
    if not policy:
        return MODEL_METHOD, UNCLASSIFIED
    stratum = classify_stratum(weekly, policy)
    method = str(policy["strata"][stratum]["method"])
    if method not in POLICY_METHODS:
        raise UnknownPolicyMethodError.for_method(method)
    return method, stratum
