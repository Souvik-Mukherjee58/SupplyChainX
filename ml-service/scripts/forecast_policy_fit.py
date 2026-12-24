"""G1: the per-stratum forecast policy: dataset, fitting, registration and held-out report.

Uses the backtest in ``scripts/forecast_backtest.py`` on two windows of 4 origins x 4 weeks:
tuning (the 4 origins before the held-out ones) and held-out (the last 4). Cases are grouped by
the stratum production assigns at each origin. The policy is the lowest held-out WAPE among the
model and the baselines, as the G1 brief specifies (decision D1, docs/overnight-2).

Usage (from ml-service/; the dataset is in data/raw/, not in git):
    python -m scripts.forecast_policy_fit --write-fixture tests/fixtures/forecast_strata_v2.json
    python -m scripts.forecast_policy_fit --report ../docs/evidence/sde3-code/G1-before.json
    python -m scripts.forecast_policy_fit --fit --register
    python -m scripts.forecast_policy_fit --report ../docs/evidence/sde3-code/G1-after.json
"""

import argparse
import json
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pandas as pd

ML_ROOT = Path(__file__).resolve().parent.parent
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from app.data_validation import validate_retail_dataframe
from app.forecast_policy import MODEL_METHOD
from app.model_runtime import LoadedModel
from app.registry import ModelRegistry
from scripts.forecast_backtest import (
    ADI_INTERMITTENT,
    HORIZON_WEEKS,
    N_ORIGINS,
    RAW_XLSX,
    STRATA,
    WINDOWS,
    Method,
    baseline_methods,
    load_active_model,
    production_method,
    run_backtest,
    sample_strata,
    series_for,
    stratify_with_cuts,
    weekly_panel,
)
from scripts.forecast_io import load_excel_fast


def without_policy(loaded: LoadedModel) -> LoadedModel:
    """The same model with no forecast policy: the model forecasts every SKU."""
    artifact = {k: v for k, v in loaded.artifact.items() if k != "forecast_policy"}
    return LoadedModel(artifact=artifact, metadata=loaded.metadata)


def complete_weeks(panel: pd.DataFrame, last_day: pd.Timestamp) -> pd.DataFrame:
    """Drop a trailing week the data does not cover in full (it would read as a demand drop)."""
    if last_day.normalize() < panel.columns[-1] + pd.Timedelta(days=6):
        return panel.iloc[:, :-1]
    return panel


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


def _clean_panel(xlsx_path: Path) -> pd.DataFrame:
    cleaned, _ = validate_retail_dataframe(load_excel_fast(xlsx_path), cap_bulk_orders=True)
    last_day = pd.Timestamp(pd.to_datetime(cleaned["InvoiceDate"]).max())
    return complete_weeks(weekly_panel(cleaned), last_day)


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
    """Write the G1 fixture, fit and register the policy, or write a report."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--write-fixture", type=Path, help="G1 sample with strata cuts")
    parser.add_argument("--fit", action="store_true")
    parser.add_argument("--register", action="store_true")
    parser.add_argument("--report", type=Path, help="report on both windows")
    args = parser.parse_args()
    registry_dir = ML_ROOT / "registry"
    dataset = build_dataset_v2(RAW_XLSX)
    if args.write_fixture:
        args.write_fixture.write_text(json.dumps(dataset, separators=(",", ":")))
    if args.fit:
        policy = fit_policy(dataset, load_active_model(registry_dir))
        print(json.dumps({s: v["method"] for s, v in policy["strata"].items()}))
        if args.register:
            print(json.dumps(register_policy(registry_dir, policy)["version"]))
    if args.report:
        args.report.write_text(
            json.dumps(report(dataset, load_active_model(registry_dir)), indent=2)
        )


if __name__ == "__main__":
    main()
