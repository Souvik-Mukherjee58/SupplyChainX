"""Non-regressing retrain-and-compare scripts for all three registered ML models."""

import json
import sys
from pathlib import Path
from typing import Any

import pandas as pd

ML_ROOT = Path(__file__).resolve().parent.parent
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from app.registry import ModelRegistry
from scripts.train_anomaly import train_anomaly, write_anomaly_model_card
from scripts.train_delivery_delay import train_delivery_delay, write_delivery_delay_model_card
from scripts.train_forecast import train_and_register, write_model_card


def retrain_and_compare(
    xlsx_path: Path,
    registry_dir: Path,
    card_path: Path,
    metric_key: str = "wape",
) -> dict[str, Any]:
    """Retrain demand forecast model and promote only if strictly better on metric_key."""
    registry = ModelRegistry(registry_dir)
    # F26: the CAS sequence of the model this candidate is compared with, read with it.
    compared_seq = registry.get_pointer("demand_forecast")["cas_seq"]
    _, current_meta = registry.load_active("demand_forecast")
    current_score = float(current_meta["selected_metrics"][metric_key])

    candidate = train_and_register(xlsx_path, registry_dir, card_path, promote=False)
    cand_score = float(candidate["mean_metrics"][candidate["algorithm"]][metric_key])

    if cand_score < current_score:
        registry.promote_cas("demand_forecast", candidate["version"], expected_cas_seq=compared_seq)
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
            "reason": (
                f"Candidate {metric_key}={cand_score} beat active {metric_key}={current_score}"
            ),
            "active_version": candidate["version"],
        }

    return {
        "promoted": False,
        "reason": f"Candidate {metric_key}={cand_score} did not beat {metric_key}={current_score}",
        "active_version": current_meta["version"],
        "rejected_candidate_version": candidate["version"],
    }


def retrain_and_compare_delivery_delay(
    registry_dir: Path,
    card_path: Path,
    df: pd.DataFrame | None = None,
) -> dict[str, Any]:
    """Retrain delivery delay model and promote only if held-out ROC-AUC improves."""
    registry = ModelRegistry(registry_dir)
    # F26: the CAS sequence of the model this candidate is compared with, read with it.
    compared_seq = registry.get_pointer("delivery_delay")["cas_seq"]
    _, current_meta = registry.load_active("delivery_delay")
    current_auc = float(current_meta["selected_metrics"]["roc_auc"])

    candidate = train_delivery_delay(registry_dir, card_path, df=df, promote=False)
    cand_auc = float(candidate["metrics"][candidate["algorithm"]]["roc_auc"])

    if cand_auc > current_auc:
        registry.promote_cas("delivery_delay", candidate["version"], expected_cas_seq=compared_seq)
        write_delivery_delay_model_card(
            card_path,
            candidate["version"],
            candidate["decision"],
            candidate["metrics"],
            candidate["split_summary"],
        )
        return {
            "promoted": True,
            "reason": f"Candidate roc_auc={cand_auc} beat active roc_auc={current_auc}",
            "active_version": candidate["version"],
        }

    return {
        "promoted": False,
        "reason": f"Candidate roc_auc={cand_auc} did not beat active roc_auc={current_auc}",
        "active_version": current_meta["version"],
        "rejected_candidate_version": candidate["version"],
    }


def retrain_and_compare_anomaly(
    registry_dir: Path,
    card_path: Path,
    df: pd.DataFrame | None = None,
) -> dict[str, Any]:
    """Retrain anomaly detector and promote only if held-out F1 improves."""
    registry = ModelRegistry(registry_dir)
    # F26: the CAS sequence of the model this candidate is compared with, read with it.
    compared_seq = registry.get_pointer("inventory_anomaly")["cas_seq"]
    _, current_meta = registry.load_active("inventory_anomaly")
    current_f1 = float(current_meta["selected_metrics"]["f1"])

    candidate = train_anomaly(registry_dir, card_path, df=df, promote=False)
    cand_f1 = float(candidate["metrics"][candidate["algorithm"]]["f1"])

    if cand_f1 > current_f1:
        registry.promote_cas(
            "inventory_anomaly", candidate["version"], expected_cas_seq=compared_seq
        )
        write_anomaly_model_card(
            card_path,
            candidate["version"],
            candidate["decision"],
            candidate["metrics"],
            candidate["split_summary"],
        )
        return {
            "promoted": True,
            "reason": f"Candidate f1={cand_f1} beat active f1={current_f1}",
            "active_version": candidate["version"],
        }

    return {
        "promoted": False,
        "reason": f"Candidate f1={cand_f1} did not beat active f1={current_f1}",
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
