"""Lead-time demand quantile (H1): how much stock covers demand until the next order can arrive.

A reorder tops stock up to the demand over the protection period (lead time plus review period)
that is not exceeded with probability ``service_level``. The point forecast stays as it is (chosen
per stratum for WAPE); this module turns it, or the SKU's own history, into that quantile. The
method per stratum is learned by ``scripts/lead_time_quantile_fit.py`` and stored in the
demand_forecast artifact under ``lead_time_quantile`` (ADR 044):

- ``forecast_error``: point forecast over the protection period plus the service-level quantile
  of backtest errors for that stratum and period, measured per week of the SKU's own level.
- ``markov_bootstrap``: for intermittent demand. Weeks with and without demand follow a two-state
  Markov chain fitted to the SKU's history, and demand sizes are drawn from its non-zero weeks,
  so zeros and clumped demand are modelled instead of averaged away.
- ``normal``: mean + z * standard deviation of weekly demand, scaled to the period (the simple
  safety-stock rule; kept as a candidate and a comparison).

Protection periods that are not whole weeks interpolate between the neighbouring whole weeks.
"""

import math
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from statistics import NormalDist
from typing import Any, Final

import numpy as np

from app.exceptions import RegistryIntegrityError

HISTORY_WEEKS: Final[int] = 52
BOOTSTRAP_PATHS: Final[int] = 2000
BOOTSTRAP_SEED: Final[int] = 20261224
FORECAST_ERROR: Final[str] = "forecast_error"
MARKOV_BOOTSTRAP: Final[str] = "markov_bootstrap"
NORMAL: Final[str] = "normal"
QUANTILE_METHODS: Final[tuple[str, ...]] = (FORECAST_ERROR, MARKOV_BOOTSTRAP, NORMAL)

# A point forecast over the first h weeks of the protection period (h = 1, 2, ...).
PointSum = Callable[[int], float]


class UnknownQuantileMethodError(RegistryIntegrityError):
    """A lead-time quantile policy in a verified artifact names a method this service lacks."""

    @classmethod
    def for_method(cls, method: str) -> "UnknownQuantileMethodError":
        """Construct the error for one unknown method name."""
        return cls(
            f"Lead-time quantile policy names unknown method {method}",
            details={"model": "demand_forecast", "method": method},
        )


@dataclass(frozen=True)
class LeadTimeDemand:
    """The quantile a reorder tops stock up to, and what it was computed from."""

    service_level: float
    protection_weeks: float
    mean: float
    quantile: float
    method: str


def _recent(weekly: Sequence[float]) -> np.ndarray:
    return np.asarray(list(weekly)[-HISTORY_WEEKS:], dtype=float)


def weekly_level(weekly: Sequence[float]) -> float:
    """Mean weekly demand over the recent history: the unit forecast errors are measured in."""
    recent = _recent(weekly)
    return float(recent.mean()) if len(recent) else 0.0


def normal_quantile(weekly: Sequence[float], weeks: int, service_level: float) -> float:
    """Mean + z * sd of weekly demand, scaled to ``weeks`` (independent weeks assumed)."""
    recent = _recent(weekly)
    if len(recent) == 0:
        return 0.0
    sd = float(recent.std(ddof=1)) if len(recent) > 1 else 0.0
    z = NormalDist().inv_cdf(service_level)
    return max(0.0, float(recent.mean()) * weeks + z * sd * math.sqrt(weeks))


def _transition_probs(nonzero: np.ndarray) -> tuple[float, float]:
    """P(demand next week | none this week), P(demand next week | demand this week)."""
    prev, nxt = nonzero[:-1], nonzero[1:]
    p01 = float(nxt[~prev].mean()) if (~prev).any() else 1.0
    p11 = float(nxt[prev].mean()) if prev.any() else float(nonzero.mean())
    return p01, p11


def markov_bootstrap_quantile(weekly: Sequence[float], weeks: int, service_level: float) -> float:
    """Service-level quantile of simulated demand over ``weeks`` (seeded, so repeatable)."""
    recent = _recent(weekly)
    nonzero = recent > 0
    sizes = recent[nonzero]
    if len(sizes) == 0:
        return 0.0
    p01, p11 = _transition_probs(nonzero)
    rng = np.random.default_rng(BOOTSTRAP_SEED)
    state = np.full(BOOTSTRAP_PATHS, bool(nonzero[-1]))
    total = np.zeros(BOOTSTRAP_PATHS)
    for _ in range(weeks):
        draw = rng.random(BOOTSTRAP_PATHS)
        state = np.where(state, draw < p11, draw < p01)
        total += np.where(state, rng.choice(sizes, BOOTSTRAP_PATHS), 0.0)
    return float(np.quantile(total, service_level, method="higher"))


def error_quantile(table: Mapping[str, Any], stratum: str, weeks: int, level: float) -> float:
    """The calibrated error quantile per week of level, for a stratum and whole-week period.

    ``table`` holds, per stratum and period length 1..h_max, the backtest errors' quantiles at the
    ``levels`` grid; levels between grid points interpolate, and periods past h_max use h_max
    (errors per week shrink as the period grows, so this over-covers rather than under-covers).
    """
    h = str(min(max(1, weeks), int(table["h_max"])))
    grid = [float(v) for v in table["levels"]]
    values = [float(v) for v in table["errors"][stratum][h]]
    return float(np.interp(level, grid, values))


def _whole_weeks(protection_weeks: float, at: Callable[[int], float]) -> float:
    """``at(h)`` interpolated to a period that is not a whole number of weeks (0 at 0 weeks)."""
    lo = math.floor(protection_weeks)
    frac = protection_weeks - lo
    low_value = at(lo) if lo >= 1 else 0.0
    if frac == 0:
        return low_value
    return low_value + frac * (at(lo + 1) - low_value)


def method_for_stratum(policy: Mapping[str, Any] | None, stratum: str) -> str:
    """The quantile method the policy names for a stratum; the normal rule without a policy."""
    if not policy:
        return NORMAL
    method = str(policy["strata"].get(stratum, {}).get("method", NORMAL))
    if method not in QUANTILE_METHODS:
        raise UnknownQuantileMethodError.for_method(method)
    return method


def lead_time_demand(
    *,
    weekly: Sequence[float],
    point_sum: PointSum,
    protection_weeks: float,
    service_level: float,
    stratum: str,
    policy: Mapping[str, Any] | None,
) -> LeadTimeDemand:
    """The service-level quantile of demand over the protection period, by the stratum's method.

    ``forecast_error`` needs a calibrated table for the stratum; without one (a policy fitted
    before this stratum existed, or the unclassified stratum) the normal rule is used and named.
    """
    method = method_for_stratum(policy, stratum)
    if method == FORECAST_ERROR and (policy is None or stratum not in policy["table"]["errors"]):
        method = NORMAL
    level = weekly_level(weekly)

    def at(weeks: int) -> float:
        if method == FORECAST_ERROR and policy is not None:
            err = error_quantile(policy["table"], stratum, weeks, service_level)
            return max(0.0, point_sum(weeks) + err * level * weeks)
        if method == MARKOV_BOOTSTRAP:
            return markov_bootstrap_quantile(weekly, weeks, service_level)
        return normal_quantile(weekly, weeks, service_level)

    return LeadTimeDemand(
        service_level=service_level,
        protection_weeks=protection_weeks,
        mean=round(_whole_weeks(protection_weeks, point_sum), 2),
        quantile=round(_whole_weeks(protection_weeks, at), 2),
        method=method,
    )
