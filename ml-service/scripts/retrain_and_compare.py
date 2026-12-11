import json
from pathlib import Path
import sys

ML_ROOT = Path(__file__).resolve().parent.parent
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from app.registry import ModelRegistry  # noqa: E402
from scripts.train_forecast import train_and_register, write_model_card  # noqa: E402


def retrain_and_compare(
    xlsx_path: Path,
    registry_dir: Path,
    card_path: Path,
    metric_key: str = "wape",
) -> dict:
    registry = ModelRegistry(registry_dir)
    _, current_meta = registry.load_active("demand_forecast")
    current_score = float(current_meta["selected_metrics"][metric_key])

    candidate = train_and_register(xlsx_path, registry_dir, card_path, promote=False)
    cand_score = float(candidate["mean_metrics"][candidate["algorithm"]][metric_key])

    # Never auto-promote a worse (or equal) candidate model
    if cand_score < current_score:
        ptr = registry.get_pointer("demand_forecast")
        registry.promote_cas("demand_forecast", candidate["version"], expected_cas_seq=ptr["cas_seq"])
        _, promoted_meta = registry.load_active("demand_forecast")
        write_model_card(
            card_path,
            candidate["version"],
            candidate["decision"],
            {
                "fold_metrics": promoted_meta["fold_metrics"],
                "mean_metrics": promoted_meta["metrics"],
                "interval_stats": promoted_meta["interval_stats"],
            },
            promoted_meta["validation_report"],
            promoted_meta["filter_report"],
            promoted_meta["validation_report"]["cleaned_rows"],
        )
        return {
            "promoted": True,
            "reason": f"Candidate {metric_key}={cand_score} improved over active {metric_key}={current_score}",
            "active_version": candidate["version"],
        }

    return {
        "promoted": False,
        "reason": f"Candidate {metric_key}={cand_score} did not improve over active {metric_key}={current_score}",
        "active_version": current_meta["version"],
        "rejected_candidate_version": candidate["version"],
    }


if __name__ == "__main__":
    raw_xlsx = ML_ROOT / "data" / "raw" / "online_retail_II.xlsx"
    res = retrain_and_compare(
        raw_xlsx,
        ML_ROOT / "registry",
        ML_ROOT / "docs" / "model_cards" / "demand_forecast.md",
    )
    print(json.dumps(res, indent=2))
