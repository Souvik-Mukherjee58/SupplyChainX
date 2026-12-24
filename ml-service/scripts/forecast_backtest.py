"""Stratified rolling-origin backtest and per-stratum forecast policy (F9, G1).

The production model was trained on the 50 best-selling SKUs. This harness measures how its
forecasts hold up for every kind of SKU a tenant may have: slow, medium and fast movers, and
intermittent ones (many zero weeks). It compares the production path (``run_demand_forecast``)
with baselines: seasonal naive (repeat the last 4 weeks), an 8-week moving average, and Croston
and SBA for intermittent demand.

Leak-free by construction: SKUs are stratified on data before the first forecast origin used, and
each forecast sees only the weeks before its origin. Two windows of 4 origins x 4 weeks:

- tuning: the 4 origins before the held-out ones; used to study the model's own bias;
- held-out: the last 4 origins; the reported numbers, and (as the G1 brief specifies) the per-
  stratum choice between the model and the best baseline (decisions D1, docs/overnight-2).

Metrics, per stratum, pooled over SKUs and origins:
- WAPE: sum |error| / sum actual.
- MASE: mean over SKU-origins of MAE / in-sample one-step naive MAE of that SKU's history.
- bias: sum (forecast - actual) / sum actual (positive = over-forecast).

Usage (from ml-service/; the dataset is in data/raw/, not in git):
    python -m scripts.forecast_backtest --write-fixture-v2 tests/fixtures/forecast_strata_v2.json
    python -m scripts.forecast_backtest --report ../docs/evidence/sde3-code/G1-before.json
    python -m scripts.forecast_backtest --fit-policy --register
    python -m scripts.forecast_backtest --report ../docs/evidence/sde3-code/G1-after.json
"""

import argparse
import json
import sys
from collections.abc import Callable, Mapping
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

ML_ROOT = Path(__file__).resolve().parent.parent
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from app.data_validation import validate_retail_dataframe
from app.forecast_policy import BASELINES, MODEL_METHOD, classify_stratum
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
# Origins counted back from the end, in windows of N_ORIGINS: held-out is the last window.
WINDOWS: Mapping[str, int] = {"tuning": N_ORIGINS, "held_out": 0}
RAW_XLSX = ML_ROOT / "data" / "raw" / "online_retail_II.xlsx"

# A method maps (weekly history, first forecast week, horizon in weeks) to a forecast path.
Method = Callable[[list[float], date, int], list[float]]


def seasonal_naive(history: list[float], _first_week: date, horizon: int) -> list[float]:
    """Repeat the last 4 weeks (the repo's seasonal-naive baseline uses a 4-week lag)."""
    return BASELINES["seasonal_naive_4w"](history, horizon)


def moving_average(history: list[float], _first_week: date, horizon: int) -> list[float]:
    """Flat forecast at the mean of the last 8 weeks."""
    return BASELINES["moving_average_8w"](history, horizon)


def baseline_methods() -> dict[str, Method]:
    """The baselines, keyed by the method names the policy uses."""

    def wrap(name: str) -> Method:
        return lambda history, _first_week, horizon: BASELINES[name](history, horizon)

    return {name: wrap(name) for name in BASELINES}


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


def without_policy(loaded: LoadedModel) -> LoadedModel:
    """The same model with no forecast policy: the model forecasts every SKU."""
    artifact = {k: v for k, v in loaded.artifact.items() if k != "forecast_policy"}
    return LoadedModel(artifact=artifact, metadata=loaded.metadata)


def weekly_panel(cleaned: pd.DataFrame) -> pd.DataFrame:
    """Weekly demand per SKU (rows) by W-MON week (columns), zero-filled."""
    dt = pd.to_datetime(cleaned["InvoiceDate"]).dt.normalize()
    week = dt - pd.to_timedelta(dt.dt.day_of_week, unit="D")
    weekly = cleaned.assign(week_start=week).groupby(["StockCode", "week_start"])["Quantity"].sum()
    panel = weekly.astype(float).unstack(fill_value=0.0)
    all_weeks = pd.date_range(panel.columns.min(), panel.columns.max(), freq="W-MON")
    return panel.reindex(columns=all_weeks, fill_value=0.0)


def complete_weeks(panel: pd.DataFrame, last_day: pd.Timestamp) -> pd.DataFrame:
    """Drop a trailing week the data does not cover in full (it would read as a demand drop)."""
    if last_day.normalize() < panel.columns[-1] + pd.Timedelta(days=6):
        return panel.iloc[:, :-1]
    return panel


def history_from_first_sale(row: Any) -> list[float]:
    """The SKU's weekly series from its first sale on."""
    values = np.asarray(row, dtype=float)
    nonzero = np.flatnonzero(values > 0)
    return values[nonzero[0] :].tolist() if len(nonzero) else []


def stratify_with_cuts(
    panel: pd.DataFrame, cutoff: int
) -> tuple[dict[str, str], tuple[float, float]]:
    """Stratum per eligible SKU and the slow/medium level cuts, from weeks before ``cutoff``."""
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
    lo, hi = (0.0, 0.0)
    if levels:
        lo, hi = (float(v) for v in np.quantile(list(levels.values()), [1 / 3, 2 / 3]))
        for sku, level in levels.items():
            strata[sku] = "slow" if level <= lo else ("medium" if level <= hi else "fast")
    return strata, (lo, hi)


def stratify(panel: pd.DataFrame, cutoff: int) -> dict[str, str]:
    """Stratum per eligible SKU, using only weeks before ``cutoff`` (the first origin)."""
    return stratify_with_cuts(panel, cutoff)[0]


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
    skip_origins: int = 0,
    strata_policy: Mapping[str, Any] | None = None,
) -> dict[str, dict[str, dict[str, float | int]]]:
    """Rolling origin over ``n_origins`` windows, leaving out the last ``skip_origins``."""
    cases: dict[str, dict[str, list[dict[str, Any]]]] = {
        s: {m: [] for m in methods} for s in STRATA
    }
    for item in series.values():
        qty = [float(q) for q in item["qty"]]
        weeks = [date.fromisoformat(w) for w in item["weeks"]]
        for k in range(n_origins + skip_origins, skip_origins, -1):
            origin = len(qty) - k * horizon
            hist = history_from_first_sale(qty[:origin])
            if len(hist) < MIN_HISTORY_WEEKS:
                continue
            actual = qty[origin : origin + horizon]
            # With thresholds, a case belongs to the stratum production would assign at this
            # origin (the policy is applied that way); without, to the sampled stratum (F9).
            stratum = classify_stratum(hist, strata_policy) if strata_policy else item["stratum"]
            for name, method in methods.items():
                fc = method(hist, weeks[origin], horizon)
                cases[stratum][name].append({"history": hist, "actual": actual, "forecast": fc})
    return {s: {m: score(c) for m, c in by_m.items()} for s, by_m in cases.items()}


def run_windows(
    dataset: dict[str, Any], methods: dict[str, Method]
) -> dict[str, dict[str, dict[str, dict[str, float | int]]]]:
    """The backtest on each window (tuning, held-out) of a v2 dataset, by runtime stratum."""
    return {
        window: run_backtest(
            dataset["series"], methods, skip_origins=skip, strata_policy=dataset["meta"]
        )
        for window, skip in WINDOWS.items()
    }


def load_active_model(registry_dir: Path) -> LoadedModel:
    """The active demand_forecast artifact, SHA-256 verified by the registry."""
    artifact, metadata = ModelRegistry(registry_dir).load_active("demand_forecast")
    return LoadedModel(artifact=artifact, metadata=metadata)


def _clean_panel(xlsx_path: Path) -> pd.DataFrame:
    cleaned, _ = validate_retail_dataframe(load_excel_fast(xlsx_path), cap_bulk_orders=True)
    last_day = pd.Timestamp(pd.to_datetime(cleaned["InvoiceDate"]).max())
    return complete_weeks(weekly_panel(cleaned), last_day)


def build_series_from_dataset(xlsx_path: Path) -> dict[str, dict[str, Any]]:
    """F9 sample: stratify before the first of the last 4 origins, and sample (all weeks kept)."""
    cleaned, _ = validate_retail_dataframe(load_excel_fast(xlsx_path), cap_bulk_orders=True)
    panel = weekly_panel(cleaned)
    cutoff = panel.shape[1] - N_ORIGINS * HORIZON_WEEKS
    return series_for(panel, sample_strata(stratify(panel, cutoff)))


def build_dataset_v2(xlsx_path: Path) -> dict[str, Any]:
    """G1 sample: complete weeks only, stratified before the first tuning origin, with the cuts."""
    panel = _clean_panel(xlsx_path)
    first_tuning_origin = panel.shape[1] - (WINDOWS["tuning"] + N_ORIGINS) * HORIZON_WEEKS
    strata, cuts = stratify_with_cuts(panel, first_tuning_origin)
    return {
        "meta": {
            "dataset": "UCI Online Retail II (CC BY 4.0)",
            "adi_intermittent": ADI_INTERMITTENT,
            "level_cuts": [round(cuts[0], 4), round(cuts[1], 4)],
            "stratified_before": panel.columns[first_tuning_origin].date().isoformat(),
            "last_complete_week": panel.columns[-1].date().isoformat(),
        },
        "series": series_for(panel, sample_strata(strata)),
    }


def default_methods(loaded: LoadedModel) -> dict[str, Method]:
    """Production path and the baselines."""
    return {
        "model": production_method(loaded),
        "seasonal_naive": seasonal_naive,
        "moving_average_8w": moving_average,
        "croston": baseline_methods()["croston"],
        "sba": baseline_methods()["sba"],
    }


def candidate_methods(loaded: LoadedModel) -> dict[str, Method]:
    """The candidates a policy chooses between: the model alone, and each baseline."""
    return {MODEL_METHOD: production_method(without_policy(loaded)), **baseline_methods()}


def fit_policy(dataset: dict[str, Any], loaded: LoadedModel) -> dict[str, Any]:
    """Per stratum, the candidate with the lowest held-out WAPE (D1), with the evidence."""
    results = run_windows(dataset, candidate_methods(loaded))
    strata: dict[str, Any] = {}
    for stratum in STRATA:
        held = results["held_out"][stratum]
        method = min(held, key=lambda m: (float(held[m]["wape"]), m != MODEL_METHOD))
        strata[stratum] = {
            "method": method,
            "held_out": held[method],
            "tuning": results["tuning"][stratum][method],
        }
    return {
        "adi_intermittent": dataset["meta"]["adi_intermittent"],
        "level_cuts": dataset["meta"]["level_cuts"],
        "strata": strata,
        "selection": "lowest held-out WAPE among the model and the baselines (decision D1)",
        "candidates": results,
        "fitted_at": datetime.now(UTC).isoformat(),
    }


def register_policy(registry_dir: Path, policy: dict[str, Any]) -> dict[str, Any]:
    """A new demand_forecast version: the active artifact plus the policy; promoted with CAS."""
    registry = ModelRegistry(registry_dir)
    artifact, metadata = registry.load_active("demand_forecast")
    runtime_policy = {k: v for k, v in policy.items() if k != "candidates"}
    new_artifact = {**artifact, "forecast_policy": runtime_policy}
    base = {k: v for k, v in metadata.items() if k not in {"version", "sha256", "created_at"}}
    version = datetime.now(UTC).strftime("v%Y%m%d%H%M%S")
    meta = registry.save_version(
        "demand_forecast",
        version,
        new_artifact,
        {**base, "parent_version": metadata["version"], "forecast_policy": policy},
    )
    pointer = registry.get_pointer("demand_forecast")
    registry.promote_cas("demand_forecast", version, expected_cas_seq=pointer.get("cas_seq", 0))
    return meta


def report(dataset: dict[str, Any], loaded: LoadedModel) -> dict[str, Any]:
    """Both windows: the served path (policy if any), the model alone, and each baseline."""
    methods = {"served": production_method(loaded), **candidate_methods(loaded)}
    policy = loaded.artifact.get("forecast_policy")
    return {
        "model_version": loaded.metadata["version"],
        "policy": {s: v["method"] for s, v in policy["strata"].items()} if policy else None,
        "meta": dataset["meta"],
        "windows": run_windows(dataset, methods),
    }


def main() -> None:
    """Write fixtures, fit and register the policy, or write a report."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, help="F9 backtest on the last 4 origins")
    parser.add_argument("--write-fixture", type=Path, help="F9 sample")
    parser.add_argument("--write-fixture-v2", type=Path, help="G1 sample with strata cuts")
    parser.add_argument("--fit-policy", action="store_true")
    parser.add_argument("--register", action="store_true")
    parser.add_argument("--report", type=Path, help="G1 report, both windows")
    args = parser.parse_args()
    registry_dir = ML_ROOT / "registry"
    if args.write_fixture or args.out:
        series = build_series_from_dataset(RAW_XLSX)
        if args.write_fixture:
            args.write_fixture.write_text(json.dumps(series, separators=(",", ":")))
        if args.out:
            result = run_backtest(series, default_methods(load_active_model(registry_dir)))
            args.out.write_text(json.dumps(result, indent=2))
    if args.write_fixture_v2 or args.fit_policy or args.report:
        dataset = build_dataset_v2(RAW_XLSX)
        if args.write_fixture_v2:
            args.write_fixture_v2.write_text(json.dumps(dataset, separators=(",", ":")))
        if args.fit_policy:
            policy = fit_policy(dataset, load_active_model(registry_dir))
            print(json.dumps({s: v["method"] for s, v in policy["strata"].items()}))
            if args.register:
                print(json.dumps(register_policy(registry_dir, policy)["version"]))
        if args.report:
            out = report(dataset, load_active_model(registry_dir))
            args.report.write_text(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
