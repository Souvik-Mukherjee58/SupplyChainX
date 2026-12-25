"""J5 / audit-1 F26: a retrain compares its candidate with the model that was active when it
started, so it promotes only if that model is still active. A promotion made during the retrain
makes the compare-and-swap fail instead of being overwritten."""

from pathlib import Path

import pytest
from sklearn.dummy import DummyRegressor

from app.registry import ModelRegistry, RegistryCasError
from scripts.retrain_and_compare import retrain_and_compare

GOOD = {"wape": 0.25, "mase": 0.85, "mae": 2.0, "rmse": 3.0, "smape": 12.0}
BETTER = {"wape": 0.10, "mase": 0.50, "mae": 1.0, "rmse": 1.5, "smape": 6.0}


def _save(registry: ModelRegistry, version: str, metrics: dict[str, float]) -> None:
    registry.save_version(
        model_name="demand_forecast",
        version=version,
        artifact=DummyRegressor(strategy="mean").fit([[1]], [10]),
        metadata={
            "algorithm": "xgboost",
            "selected_metrics": metrics,
            "metrics": metrics,
            "fold_metrics": [metrics],
            "interval_stats": {},
            "validation_report": {"cleaned_rows": 1000},
            "filter_report": {"selected_skus": 50},
        },
    )


def test_a_promotion_during_the_retrain_is_not_overwritten(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    registry = ModelRegistry(tmp_path)
    _save(registry, "v-good", GOOD)
    registry.promote_cas("demand_forecast", "v-good", expected_cas_seq=0)
    _save(registry, "v-hotfix", GOOD)

    def train_while_someone_promotes(
        _xlsx: Path, reg_dir: Path, _card: Path, promote: bool = False
    ) -> dict[str, object]:
        reg = ModelRegistry(reg_dir)
        seq = reg.get_pointer("demand_forecast")["cas_seq"]
        reg.promote_cas("demand_forecast", "v-hotfix", expected_cas_seq=seq)
        _save(reg, "v-candidate", BETTER)
        return {
            "version": "v-candidate",
            "algorithm": "xgboost",
            "decision": {"selected_algorithm": "xgboost", "is_baseline": False},
            "mean_metrics": {"xgboost": BETTER},
        }

    monkeypatch.setattr(
        "scripts.retrain_and_compare.train_and_register", train_while_someone_promotes
    )
    # The model card is not under test; it needs a full training report.
    monkeypatch.setattr("scripts.retrain_and_compare.write_model_card", lambda *_a, **_k: None)
    with pytest.raises(RegistryCasError):
        retrain_and_compare(tmp_path / "dummy.xlsx", tmp_path, tmp_path / "card.md")
    assert registry.get_pointer("demand_forecast")["active_version"] == "v-hotfix"
