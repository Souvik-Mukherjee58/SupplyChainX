"""H1: held-out simulation of the reorder policies, on SKUs the fit never saw.

The evaluation SKUs are eligible SKUs outside the G1 sample (the 160 SKUs the point-forecast
policy and the quantile policy were fitted on), stratified like G1, seeded. They are simulated
over weeks ``EVAL_START`` to the end with lead times of 1, 2 and 4 weeks and a weekly review:

- ``quantile``: order up to the lead-time demand quantile at the target (production code);
- ``old_point``: order up to the point forecast over the lead time plus the default safety stock
  (the formula before H1);
- ``normal_nominal``: the simple safety-stock rule, mean + 1.645 * sd of lead-time demand;
- ``normal_matched``: the simple rule with z raised or lowered until it reaches the cycle service
  the quantile policy achieved, so stock can be compared at the same service level.

Usage (from ml-service/; the dataset is in data/raw/, not in git):
    python -m scripts.reorder_evaluation --write-fixture tests/fixtures/reorder_eval_skus.json
    python -m scripts.reorder_evaluation --out ../docs/evidence/sde3-9b/H1-after.json
"""

import argparse
import json
import sys
from collections.abc import Mapping
from pathlib import Path
from statistics import NormalDist
from typing import Any

import numpy as np

ML_ROOT = Path(__file__).resolve().parent.parent
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from app.forecast_policy import STRATA
from app.model_runtime import LoadedModel
from scripts.forecast_backtest import (
    RAW_XLSX,
    SEED,
    load_active_model,
    series_for,
    stratify_with_cuts,
)
from scripts.forecast_policy_fit import _clean_panel
from scripts.lead_time_quantile_fit import (
    EVAL_START,
    FIT_FIXTURE,
    LEAD_WEEKS,
    TARGET,
    PointForecasts,
    cases_at,
    old_point_policy,
    quantile_policy,
    runner,
)
from scripts.reorder_simulation import normal_rule, z_for_service

EVAL_PER_STRATUM = 60
EVAL_FIXTURE = ML_ROOT / "tests" / "fixtures" / "reorder_eval_skus.json"


def build_eval_dataset(per_stratum: int = EVAL_PER_STRATUM) -> dict[str, Any]:
    """Eligible SKUs not in the G1 sample, stratified as G1 did, a seeded sample per stratum."""
    panel = _clean_panel(RAW_XLSX)
    fit = json.loads(FIT_FIXTURE.read_text())
    first_tuning_origin = panel.shape[1] - 32
    strata, _ = stratify_with_cuts(panel, first_tuning_origin)
    rng = np.random.default_rng(SEED + 1)
    chosen = {}
    for name in STRATA:
        pool = sorted(s for s, st in strata.items() if st == name and s not in fit["series"])
        take = min(per_stratum, len(pool))
        chosen[name] = sorted(rng.choice(pool, size=take, replace=False).tolist())
    return {"meta": fit["meta"], "series": series_for(panel, chosen)}


def evaluate(eval_data: Mapping[str, Any], loaded: LoadedModel) -> dict[str, Any]:
    """Each policy per stratum over the held-out weeks; normal_matched at the quantile's service."""
    series, meta = eval_data["series"], eval_data["meta"]
    fc = PointForecasts(loaded, series)
    end = len(next(iter(series.values()))["qty"])
    cases = cases_at(series, meta, EVAL_START)
    run = runner(cases, (EVAL_START, end))
    out: dict[str, Any] = {"old_point": run(old_point_policy(fc))}
    policy = loaded.artifact.get("lead_time_quantile")
    if policy:
        out["quantile"] = run(quantile_policy(policy, meta, fc))
    out["normal_nominal"] = run(normal_rule(NormalDist().inv_cdf(TARGET)))
    if policy:
        out["normal_matched"] = {}
        for s in STRATA:
            one = runner({s: cases[s]}, (EVAL_START, end))
            z, result = z_for_service(one, s, float(out["quantile"][s]["cycle_service"]))
            out["normal_matched"][s] = {**result, "z": z}
    return {
        "model_version": loaded.metadata["version"],
        "policy": {s: v["method"] for s, v in policy["strata"].items()} if policy else None,
        "skus": {s: len(c) for s, c in cases.items()},
        "weeks": [EVAL_START, end],
        "lead_weeks": list(LEAD_WEEKS),
        "target": TARGET,
        "results": out,
    }


def summary_rows(result: Mapping[str, Any]) -> list[str]:
    """A markdown table: per stratum and policy, service, fill rate and stock."""
    rows = [
        "| Stratum | Policy | Cycle service | Fill rate | Avg stock | Weeks of stock |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for s in STRATA:
        for name, by_stratum in result["results"].items():
            r = by_stratum[s]
            rows.append(
                f"| {s} | {name} | {r['cycle_service']:.3f} | {r['fill_rate']:.3f} "
                f"| {r['avg_stock']:.1f} | {r['weeks_of_stock']:.2f} |"
            )
    return rows


def main() -> None:
    """Write the evaluation fixture, or run the held-out simulation."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--write-fixture", type=Path)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    if args.write_fixture:
        args.write_fixture.write_text(json.dumps(build_eval_dataset(), separators=(",", ":")))
    if args.out:
        data = json.loads(EVAL_FIXTURE.read_text())
        result = evaluate(data, load_active_model(ML_ROOT / "registry"))
        args.out.write_text(json.dumps(result, indent=2))
        args.out.with_suffix(".md").write_text("\n".join(summary_rows(result)) + "\n")


if __name__ == "__main__":
    main()
