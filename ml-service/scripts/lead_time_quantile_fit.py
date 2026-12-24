"""H1: fit and select the lead-time demand quantile per stratum (evaluation: reorder_evaluation).

Data (UCI Online Retail II, complete weeks; week indices count from the first week):
- Calibration: the 160 SKUs the G1 point-forecast policy was fitted on (fixture v2), weeks before
  ``EVAL_START``. Backtest errors of the served point forecast give the ``forecast_error`` table;
  a simulation of each candidate method on the same SKUs and weeks picks the method per stratum.
- Evaluation: SKUs never used by G1 or by this fit (``build_eval_dataset``), simulated over weeks
  ``EVAL_START`` to the end. The point-forecast policy and the quantiles were chosen without them.

Usage (from ml-service/):
    python -m scripts.lead_time_quantile_fit --fit             # print the selection
    python -m scripts.lead_time_quantile_fit --fit --register  # and register a new version
"""

import argparse
import json
import sys
from collections.abc import Mapping
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import numpy as np

ML_ROOT = Path(__file__).resolve().parent.parent
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from app.forecast_policy import STRATA, classify_stratum
from app.lead_time_quantile import (
    MARKOV_BOOTSTRAP,
    NORMAL,
    QUANTILE_METHODS,
    lead_time_demand,
    weekly_level,
)
from app.model_runtime import LoadedModel
from app.registry import ModelRegistry
from scripts.forecast_backtest import (
    MIN_HISTORY_WEEKS,
    history_from_first_sale,
    load_active_model,
    production_method,
)
from scripts.reorder_simulation import OrderUpTo, simulate, z_for_service

TARGET = 0.95
TOLERANCE = 0.03
OLD_SAFETY_STOCK = 5.0  # the product model's default safetyStock, used by the old formula
LEAD_WEEKS = (1, 2, 4)
H_MAX = 8  # the longest period the error table covers (the forecast horizon cap is 60 days)
CAL_FIRST_ORIGIN = 40
SELECTION_START = 53
EVAL_START = 79
MIN_SAVING = 0.05
ZERO_AWARE = (MARKOV_BOOTSTRAP,)
LEVELS = [round(x, 3) for x in (*np.arange(0.5, 0.95, 0.05), 0.96, 0.97, 0.98, 0.99, 0.995)]
FIT_FIXTURE = ML_ROOT / "tests" / "fixtures" / "forecast_strata_v2.json"


class PointForecasts:
    """The served point forecast's first ``H_MAX`` weeks per (SKU, origin), computed once."""

    def __init__(self, loaded: LoadedModel, series: Mapping[str, Any]) -> None:
        self._method = production_method(loaded)
        self.qty = {sku: [float(q) for q in item["qty"]] for sku, item in series.items()}
        self._first_week = date.fromisoformat(next(iter(series.values()))["weeks"][0])
        self._cache: dict[tuple[str, int], list[float]] = {}

    def path(self, sku: str, t: int) -> list[float]:
        """Weekly forecasts from week t on, made with weeks before t."""
        key = (sku, t)
        if key not in self._cache:
            week = self._first_week + timedelta(weeks=t)
            hist = history_from_first_sale(self.qty[sku][:t])
            self._cache[key] = self._method(hist, week, H_MAX)
        return self._cache[key]


def cases_at(series: Mapping[str, Any], policy_meta: Mapping[str, Any], at: int) -> dict[str, Any]:
    """SKUs grouped by the stratum production assigns them at week ``at``."""
    cases: dict[str, list[tuple[str, list[float]]]] = {s: [] for s in STRATA}
    for sku, item in series.items():
        qty = [float(q) for q in item["qty"]]
        hist = history_from_first_sale(qty[:at])
        if len(hist) >= MIN_HISTORY_WEEKS:
            cases[classify_stratum(hist, policy_meta)].append((sku, qty))
    return cases


def error_table(
    series: Mapping[str, Any], policy_meta: Mapping[str, Any], fc: PointForecasts
) -> dict[str, Any]:
    """Quantiles of (actual - forecast) / (weekly level * weeks) per stratum and period length."""
    errors: dict[str, dict[int, list[float]]] = {
        s: {h: [] for h in range(1, H_MAX + 1)} for s in STRATA
    }
    for sku, item in series.items():
        qty = [float(q) for q in item["qty"]]
        for t in range(CAL_FIRST_ORIGIN, EVAL_START):
            hist = history_from_first_sale(qty[:t])
            level = weekly_level(hist)
            if len(hist) < MIN_HISTORY_WEEKS or level <= 0:
                continue
            stratum, path = classify_stratum(hist, policy_meta), fc.path(sku, t)
            for h in range(1, min(H_MAX, EVAL_START - t) + 1):
                errors[stratum][h].append((sum(qty[t : t + h]) - sum(path[:h])) / (level * h))
    return {
        "levels": LEVELS,
        "h_max": H_MAX,
        "errors": {
            s: {str(h): np.quantile(v, LEVELS).round(4).tolist() for h, v in by_h.items() if v}
            for s, by_h in errors.items()
        },
        "samples": {s: {str(h): len(v) for h, v in by_h.items()} for s, by_h in errors.items()},
    }


def quantile_policy(
    policy: Mapping[str, Any],
    forecast_meta: Mapping[str, Any],
    fc: PointForecasts,
    level: float = TARGET,
) -> OrderUpTo:
    """The production quantile (``lead_time_demand``) as an order-up-to level."""

    def order_up_to(history: list[float], lead: int, sku: str, t: int) -> float:
        path = fc.path(sku, t)
        return lead_time_demand(
            weekly=history,
            point_sum=lambda h: sum(path[:h]),
            protection_weeks=lead + 1,
            service_level=level,
            stratum=classify_stratum(history, forecast_meta),
            policy=policy,
        ).quantile

    return order_up_to


def old_point_policy(fc: PointForecasts) -> OrderUpTo:
    """Before H1: point forecast over the lead time plus the default safety stock."""

    def order_up_to(_history: list[float], lead: int, sku: str, t: int) -> float:
        return sum(fc.path(sku, t)[:lead]) + OLD_SAFETY_STOCK

    return order_up_to


def runner(cases: Mapping[str, Any], window: tuple[int, int]) -> Any:
    return lambda policy: simulate(cases, policy, window, LEAD_WEEKS, history_from_first_sale)


def select_methods(
    table: Mapping[str, Any],
    cases: Mapping[str, Any],
    forecast_meta: Mapping[str, Any],
    fc: PointForecasts,
) -> dict[str, Any]:
    """Per stratum, the candidate with the least stock at the service level it reaches.

    Each candidate's stock is divided by the normal rule's at the same cycle service (z found by
    bisection), so a method is not preferred just for aiming lower. Candidates outside the
    tolerance of the target are dropped. Intermittent SKUs use a method that models zero weeks
    (the H1 brief). Elsewhere a method other than the simple normal rule must save more than
    ``MIN_SAVING`` of stock to be chosen (decision recorded in docs/overnight-3/decisions.md).
    """
    run = runner(cases, (SELECTION_START, EVAL_START))
    results: dict[str, Any] = {}
    for m in QUANTILE_METHODS:
        one = {"strata": {s: {"method": m} for s in STRATA}, "table": table}
        results[m] = run(quantile_policy(one, forecast_meta, fc))
        for s in STRATA:
            one = runner({s: cases[s]}, (SELECTION_START, EVAL_START))
            _, matched = z_for_service(one, s, float(results[m][s]["cycle_service"]))
            results[m][s]["stock_vs_normal"] = round(
                float(results[m][s]["avg_stock"]) / max(float(matched["avg_stock"]), 1e-9), 4
            )
    strata: dict[str, Any] = {}
    for s in STRATA:
        allowed = ZERO_AWARE if s == "intermittent" else QUANTILE_METHODS
        within = [
            m for m in allowed if abs(float(results[m][s]["cycle_service"]) - TARGET) <= TOLERANCE
        ] or list(allowed)
        best = min(within, key=lambda m, s=s: float(results[m][s]["stock_vs_normal"]))
        if NORMAL in within and float(results[best][s]["stock_vs_normal"]) > 1 - MIN_SAVING:
            best = NORMAL
        strata[s] = {"method": best, "selection": results[best][s]}
    return {"strata": strata, "candidates": results}


def fit(loaded: LoadedModel) -> dict[str, Any]:
    """Error table and per-stratum methods from the calibration SKUs and weeks only."""
    data = json.loads(FIT_FIXTURE.read_text())
    series, meta = data["series"], data["meta"]
    fc = PointForecasts(loaded, series)
    table = error_table(series, meta, fc)
    chosen = select_methods(table, cases_at(series, meta, SELECTION_START), meta, fc)
    return {
        "strata": {s: {"method": v["method"]} for s, v in chosen["strata"].items()},
        "table": table,
        "target_for_selection": TARGET,
        "selection": "within 3 points of the target cycle service on calibration, least stock",
        "selection_results": chosen,
        "fitted_at": datetime.now(UTC).isoformat(),
    }


def register(registry_dir: Path, policy: dict[str, Any]) -> str:
    """A new demand_forecast version: the active artifact plus the quantile policy (CAS)."""
    registry = ModelRegistry(registry_dir)
    artifact, metadata = registry.load_active("demand_forecast")
    runtime = {k: v for k, v in policy.items() if k != "selection_results"}
    base = {k: v for k, v in metadata.items() if k not in {"version", "sha256", "created_at"}}
    version = datetime.now(UTC).strftime("v%Y%m%d%H%M%S")
    registry.save_version(
        "demand_forecast",
        version,
        {**artifact, "lead_time_quantile": runtime},
        {**base, "parent_version": metadata["version"], "lead_time_quantile": policy},
    )
    pointer = registry.get_pointer("demand_forecast")
    registry.promote_cas("demand_forecast", version, expected_cas_seq=pointer.get("cas_seq", 0))
    return version


def main() -> None:
    """Fit the quantile policy on calibration data, and register it."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--fit", action="store_true")
    parser.add_argument("--register", action="store_true")
    args = parser.parse_args()
    registry_dir = ML_ROOT / "registry"
    if args.fit:
        policy = fit(load_active_model(registry_dir))
        print(json.dumps({s: v["method"] for s, v in policy["strata"].items()}))
        if args.register:
            print(register(registry_dir, policy))
        else:
            print(json.dumps(policy["selection_results"]["candidates"], indent=1))


if __name__ == "__main__":
    main()
