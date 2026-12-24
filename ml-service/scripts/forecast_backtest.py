"""Stratified rolling-origin backtest of the demand forecast across sales volumes (F9).

The production model was trained on the 50 best-selling SKUs. This harness measures how its
forecasts hold up for every kind of SKU a tenant may have: slow, medium and fast movers, and
intermittent ones (many zero weeks). It compares the production path (``run_demand_forecast``)
with two simple baselines, seasonal naive (repeat the last 4 weeks) and an 8-week moving average,
plus any candidate methods passed in.

Leak-free by construction: SKUs are stratified on data before the first origin only, and each
forecast sees only the weeks before its origin.

Metrics, per stratum, pooled over SKUs and origins:
- WAPE: sum |error| / sum actual.
- MASE: mean over SKU-origins of MAE / in-sample one-step naive MAE of that SKU's history.
- bias: sum (forecast - actual) / sum actual (positive = over-forecast).

Usage (from ml-service/):
    python -m scripts.forecast_backtest --out ../docs/evidence/sde3/F9-backtest.json
    python -m scripts.forecast_backtest --write-fixture tests/fixtures/forecast_strata.json
"""

import argparse
import json
import sys
from collections.abc import Callable
from datetime import date, timedelta
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

ML_ROOT = Path(__file__).resolve().parent.parent
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from app.data_validation import validate_retail_dataframe
from app.inference import run_demand_forecast
from app.model_runtime import LoadedModel
from app.registry import ModelRegistry
from app.schemas import ForecastRequest, HistoryPoint
from scripts.forecast_io import load_excel_fast

SEED = 42
HORIZON_WEEKS = 4
N_ORIGINS = 4
MIN_HISTORY_WEEKS = 26
PER_STRATUM = 40
# Syntetos-Boylan: an average inter-demand interval above 1.32 weeks is intermittent.
ADI_INTERMITTENT = 1.32
STRATA = ("slow", "medium", "fast", "intermittent")

# A method maps (weekly history, first forecast week, horizon in weeks) to a forecast path.
Method = Callable[[list[float], date, int], list[float]]


def seasonal_naive(history: list[float], _first_week: date, horizon: int) -> list[float]:
    """Repeat the last 4 weeks (the repo's seasonal-naive baseline uses a 4-week lag)."""
    season = history[-4:] if len(history) >= 4 else [float(np.mean(history))] * 4
    return [float(season[i % 4]) for i in range(horizon)]


def moving_average(history: list[float], _first_week: date, horizon: int) -> list[float]:
    """Flat forecast at the mean of the last 8 weeks."""
    return [float(np.mean(history[-8:]))] * horizon


def production_method(loaded: LoadedModel) -> Method:
    """The production forecast path, fed the history as one point per week."""

    def forecast(history: list[float], first_week: date, horizon: int) -> list[float]:
        last_week = first_week - timedelta(weeks=1)
        start = last_week - timedelta(weeks=len(history) - 1)
        points = [
            HistoryPoint(date=start + timedelta(weeks=i), quantity=round(q))
            for i, q in enumerate(history)
        ]
        req = ForecastRequest(sku="backtest", horizon_days=horizon * 7, history=points)
        resp = run_demand_forecast(loaded, req)
        path = [p.predicted_qty for p in resp.forecast][:horizon]
        return path if len(path) == horizon else [0.0] * horizon

    return forecast


def weekly_panel(cleaned: pd.DataFrame) -> pd.DataFrame:
    """Weekly demand per SKU (rows) by W-MON week (columns), zero-filled."""
    dt = pd.to_datetime(cleaned["InvoiceDate"]).dt.normalize()
    week = dt - pd.to_timedelta(dt.dt.day_of_week, unit="D")
    weekly = cleaned.assign(week_start=week).groupby(["StockCode", "week_start"])["Quantity"].sum()
    panel = weekly.astype(float).unstack(fill_value=0.0)
    all_weeks = pd.date_range(panel.columns.min(), panel.columns.max(), freq="W-MON")
    return panel.reindex(columns=all_weeks, fill_value=0.0)


def history_from_first_sale(row: Any) -> list[float]:
    """The SKU's weekly series from its first sale on."""
    values = np.asarray(row, dtype=float)
    nonzero = np.flatnonzero(values > 0)
    return values[nonzero[0] :].tolist() if len(nonzero) else []


def stratify(panel: pd.DataFrame, cutoff: int) -> dict[str, str]:
    """Stratum per eligible SKU, using only weeks before ``cutoff`` (the first origin)."""
    levels: dict[str, float] = {}
    strata: dict[str, str] = {}
    for sku, row in panel.iloc[:, :cutoff].iterrows():
        hist = history_from_first_sale(row.to_numpy())
        if len(hist) < MIN_HISTORY_WEEKS:
            continue
        nonzero = sum(1 for q in hist if q > 0)
        if len(hist) / max(nonzero, 1) > ADI_INTERMITTENT:
            strata[str(sku)] = "intermittent"
        else:
            levels[str(sku)] = float(np.mean(hist))
    if levels:
        lo, hi = np.quantile(list(levels.values()), [1 / 3, 2 / 3])
        for sku, level in levels.items():
            strata[sku] = "slow" if level <= lo else ("medium" if level <= hi else "fast")
    return strata


def sample_strata(strata: dict[str, str], per_stratum: int = PER_STRATUM) -> dict[str, list[str]]:
    """A seeded sample of up to ``per_stratum`` SKUs from each stratum."""
    rng = np.random.default_rng(SEED)
    chosen: dict[str, list[str]] = {}
    for name in STRATA:
        skus = sorted(s for s, st in strata.items() if st == name)
        take = min(per_stratum, len(skus))
        chosen[name] = sorted(rng.choice(skus, size=take, replace=False).tolist()) if take else []
    return chosen


def _naive_scale(history: list[float]) -> float:
    diffs = np.abs(np.diff(np.asarray(history, dtype=float)))
    return float(diffs.mean()) if len(diffs) else 0.0


def score(cases: list[dict[str, Any]]) -> dict[str, float | int]:
    """Pooled WAPE and bias, mean MASE, over forecast cases {history, actual, forecast}."""
    abs_err = sum(float(np.abs(np.subtract(c["forecast"], c["actual"])).sum()) for c in cases)
    err = sum(float(np.subtract(c["forecast"], c["actual"]).sum()) for c in cases)
    total = sum(float(np.sum(c["actual"])) for c in cases)
    mases = [
        float(np.abs(np.subtract(c["forecast"], c["actual"])).mean()) / s
        for c in cases
        if (s := _naive_scale(c["history"])) > 0
    ]
    return {
        "wape": round(abs_err / total, 4) if total > 0 else float("nan"),
        "mase": round(float(np.mean(mases)), 4) if mases else float("nan"),
        "bias": round(err / total, 4) if total > 0 else float("nan"),
        "cases": len(cases),
    }


def series_for(panel: pd.DataFrame, chosen: dict[str, list[str]]) -> dict[str, dict[str, Any]]:
    """The sampled SKUs' full weekly series, keyed by SKU, with their stratum."""
    weeks = [d.date().isoformat() for d in panel.columns]
    return {
        sku: {"stratum": name, "weeks": weeks, "qty": panel.loc[sku].round().tolist()}
        for name, skus in chosen.items()
        for sku in skus
    }


def run_backtest(
    series: dict[str, dict[str, Any]],
    methods: dict[str, Method],
    n_origins: int = N_ORIGINS,
    horizon: int = HORIZON_WEEKS,
) -> dict[str, dict[str, dict[str, float | int]]]:
    """Rolling-origin backtest: the last ``n_origins`` non-overlapping ``horizon``-week windows."""
    cases: dict[str, dict[str, list[dict[str, Any]]]] = {
        s: {m: [] for m in methods} for s in STRATA
    }
    for item in series.values():
        qty = [float(q) for q in item["qty"]]
        weeks = [date.fromisoformat(w) for w in item["weeks"]]
        for k in range(n_origins, 0, -1):
            origin = len(qty) - k * horizon
            hist = history_from_first_sale(qty[:origin])
            if len(hist) < MIN_HISTORY_WEEKS:
                continue
            actual = qty[origin : origin + horizon]
            for name, method in methods.items():
                fc = method(hist, weeks[origin], horizon)
                cases[item["stratum"]][name].append(
                    {"history": hist, "actual": actual, "forecast": fc}
                )
    return {s: {m: score(c) for m, c in by_m.items()} for s, by_m in cases.items()}


def load_active_model(registry_dir: Path) -> LoadedModel:
    """The active demand_forecast artifact, SHA-256 verified by the registry."""
    artifact, metadata = ModelRegistry(registry_dir).load_active("demand_forecast")
    return LoadedModel(artifact=artifact, metadata=metadata)


def build_series_from_dataset(xlsx_path: Path) -> dict[str, dict[str, Any]]:
    """Clean the dataset as training does, stratify before the first origin, and sample."""
    cleaned, _ = validate_retail_dataframe(load_excel_fast(xlsx_path), cap_bulk_orders=True)
    panel = weekly_panel(cleaned)
    cutoff = panel.shape[1] - N_ORIGINS * HORIZON_WEEKS
    return series_for(panel, sample_strata(stratify(panel, cutoff)))


def default_methods(loaded: LoadedModel) -> dict[str, Method]:
    """Production path and the two baselines."""
    return {
        "model": production_method(loaded),
        "seasonal_naive": seasonal_naive,
        "moving_average_8w": moving_average,
    }


def main() -> None:
    """Run the backtest on the dataset, or write the regression-test fixture."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path)
    parser.add_argument("--write-fixture", type=Path)
    args = parser.parse_args()
    series = build_series_from_dataset(ML_ROOT / "data" / "raw" / "online_retail_II.xlsx")
    if args.write_fixture:
        args.write_fixture.write_text(json.dumps(series, separators=(",", ":")))
    if args.out:
        result = run_backtest(series, default_methods(load_active_model(ML_ROOT / "registry")))
        args.out.write_text(json.dumps(result, indent=2))
        print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
