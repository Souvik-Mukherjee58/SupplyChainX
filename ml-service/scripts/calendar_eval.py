"""E3: does the learned calendar dominate low-history forecasts? Before/after on the G1 sample.

Runs the served forecast path on the committed G1 sample (tests/fixtures/forecast_strata_v2.json)
with a calendar-shrinkage policy override, and reports pooled WAPE and bias:

- ``strata``: the G1 windows (tuning, held_out) per runtime stratum, as tests/test_forecast_heldout
  builds them, plus all strata pooled.
- ``weeks_50_53``: December 2010 (the held-out window ends in November 2011, so it has no weeks
  50-53): origins whose 4 weeks reach ISO weeks 50-52, scored on those weeks only.
- ``low_history``: the same origins with the history cut to its last 4, 7, 12 or 20 weeks, as a
  tenant that has only recorded that long would send it.

Candidates are compared on the tuning window only (``--select``); held-out is reported, never
used to choose (ADR-053).

Usage (from ml-service/):
    python -m scripts.calendar_eval --out ../docs/evidence/overnight-7/E3-backtest.json
"""

import argparse
import json
import sys
from collections.abc import Callable, Mapping
from datetime import date
from pathlib import Path
from typing import Any

ML_ROOT = Path(__file__).resolve().parent.parent
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from app.forecast_policy import classify_stratum
from app.model_runtime import LoadedModel
from scripts.forecast_backtest import (
    HORIZON_WEEKS,
    MIN_HISTORY_WEEKS,
    N_ORIGINS,
    STRATA,
    WINDOWS,
    history_from_first_sale,
    load_active_model,
    production_method,
    score,
)

FIXTURE = ML_ROOT / "tests" / "fixtures" / "forecast_strata_v2.json"
# First forecast weeks whose 4-week windows reach ISO weeks 50-52 of 2010.
DECEMBER_FIRST_WEEKS = ("2010-11-29", "2010-12-06", "2010-12-13", "2010-12-20")
TRUNCATIONS = (4, 7, 12, 20)
# No shrinkage: the calendar always has its full effect (the behaviour before E3).
BEFORE: Mapping[str, float] = {"start_weeks": -1.0, "full_weeks": 0.0}
CANDIDATES: Mapping[str, Mapping[str, float]] = {
    "before": BEFORE,
    "linear_0_52": {"start_weeks": 0.0, "full_weeks": 52.0},
    "linear_8_52": {"start_weeks": 8.0, "full_weeks": 52.0},
    "linear_0_39": {"start_weeks": 0.0, "full_weeks": 39.0},
    "linear_0_26": {"start_weeks": 0.0, "full_weeks": 26.0},
    "drop_below_26": {"start_weeks": 25.999, "full_weeks": 26.0},
}

Case = dict[str, Any]
Forecaster = Callable[[list[float], date, int], list[float]]


def with_calendar(loaded: LoadedModel, policy: Mapping[str, float]) -> LoadedModel:
    """The model with a calendar-shrinkage policy override."""
    return LoadedModel(
        artifact={**loaded.artifact, "calendar_shrinkage": dict(policy)}, metadata=loaded.metadata
    )


def window_origins(n_weeks: int, window: str) -> list[int]:
    """Origin indices (first forecast week) of a G1 window, oldest first."""
    skip = WINDOWS[window]
    return [n_weeks - k * HORIZON_WEEKS for k in range(N_ORIGINS + skip, skip, -1)]


def _cases(
    series: Mapping[str, Any],
    forecast: Forecaster,
    meta: Mapping[str, Any],
    origins_for: Callable[[list[str]], list[int]],
    truncate: int | None = None,
    week_filter: Callable[[date], bool] | None = None,
) -> dict[str, list[Case]]:
    """Forecast cases by the stratum production assigns, optionally truncated and filtered."""
    out: dict[str, list[Case]] = {s: [] for s in STRATA}
    for item in series.values():
        qty = [float(q) for q in item["qty"]]
        weeks = [date.fromisoformat(w) for w in item["weeks"]]
        for origin in origins_for(item["weeks"]):
            hist = history_from_first_sale(qty[:origin])
            if len(hist) < MIN_HISTORY_WEEKS:
                continue
            if truncate is not None:
                hist = hist[-truncate:]
            targets = weeks[origin : origin + HORIZON_WEEKS]
            keep = [i for i, w in enumerate(targets) if week_filter is None or week_filter(w)]
            fc = forecast(hist, weeks[origin], HORIZON_WEEKS)
            out[classify_stratum(hist, meta)].append(
                {
                    "history": hist,
                    "actual": [qty[origin + i] for i in keep],
                    "forecast": [fc[i] for i in keep],
                }
            )
    return out


def _scored(by_stratum: dict[str, list[Case]]) -> dict[str, Any]:
    pooled = [c for cases in by_stratum.values() for c in cases]
    return {**{s: score(c) for s, c in by_stratum.items()}, "all": score(pooled)}


def evaluate(dataset: Mapping[str, Any], loaded: LoadedModel) -> dict[str, Any]:
    """Every view for one model (with its calendar policy)."""
    series, meta = dataset["series"], dataset["meta"]
    forecast = production_method(loaded)

    def december(weeks: list[str]) -> list[int]:
        return [weeks.index(w) for w in DECEMBER_FIRST_WEEKS if w in weeks]

    def in_50_53(w: date) -> bool:
        return w.isocalendar().week >= 50

    def window(name: str) -> Callable[[list[str]], list[int]]:
        return lambda weeks: window_origins(len(weeks), name)

    views: dict[str, Any] = {
        # The G1 windows exactly as run_backtest builds them, plus the pooled "all".
        "strata": {w: _scored(_cases(series, forecast, meta, window(w))) for w in WINDOWS},
        "weeks_50_53": _scored(_cases(series, forecast, meta, december, None, in_50_53)),
        "low_history": {},
    }
    for n in TRUNCATIONS:
        views["low_history"][f"{n}w"] = {
            "tuning": _scored(_cases(series, forecast, meta, window("tuning"), n)),
            "held_out": _scored(_cases(series, forecast, meta, window("held_out"), n)),
            "weeks_50_53": _scored(_cases(series, forecast, meta, december, n, in_50_53)),
        }
    return views


def main() -> None:
    """Evaluate every candidate policy and write the report."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--only", nargs="*", help="candidate names (default: all)")
    args = parser.parse_args()
    dataset = json.loads(FIXTURE.read_text())
    loaded = load_active_model(ML_ROOT / "registry")
    names = args.only or list(CANDIDATES)
    report = {
        "model_version": loaded.metadata["version"],
        "candidates": {n: dict(CANDIDATES[n]) for n in names},
        "results": {n: evaluate(dataset, with_calendar(loaded, CANDIDATES[n])) for n in names},
    }
    args.out.write_text(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
