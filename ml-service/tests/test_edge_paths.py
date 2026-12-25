"""Edge paths of the ML service that the main tests do not reach, each pinned to its behaviour."""

import threading
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pytest

from app import registry_lock
from app.demand_forecast import interval_scale_for, level_scale_for
from app.explain import compute_feature_contributions, observed_weekly_series
from app.forecast_policy import seasonal_naive_4w
from app.model_runtime import extract_numeric_metrics
from app.registry import ModelRegistry, RegistryLockTimeoutError, RegistryVersionExistsError
from app.schemas import HistoryPoint


def test_scales_fall_back_to_one_without_a_usable_level() -> None:
    assert interval_scale_for(5.0, 0.0) == 1.0
    assert level_scale_for(0.0, 10.0) == 1.0
    assert level_scale_for(5.0, 0.0) == 1.0


def test_no_feature_columns_means_no_contributions() -> None:
    row = np.zeros((1, 0), dtype=np.float64)
    assert compute_feature_contributions(object(), row, [], {}, 0.0, False) == []


def test_as_of_with_only_the_current_week_has_no_complete_weeks() -> None:
    as_of = date(2026, 3, 4)  # a Wednesday
    last_week, series = observed_weekly_series(
        [HistoryPoint(date=as_of - timedelta(days=1), quantity=5)], as_of
    )
    assert series == []
    assert last_week == date(2026, 2, 23)


def test_seasonal_naive_without_history_forecasts_zero() -> None:
    assert seasonal_naive_4w([], 3) == [0.0, 0.0, 0.0]


def test_metrics_that_are_not_a_mapping_are_ignored() -> None:
    assert extract_numeric_metrics({"selected_metrics": [1, 2]}) == {}


def test_a_held_lock_times_out(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    registry = ModelRegistry(tmp_path)
    registry.save_version("demand_forecast", "v-a", {"v": 1}, {"algorithm": "t"})
    monkeypatch.setattr(registry_lock, "LOCK_TIMEOUT_S", 0.1)
    errors: list[RegistryLockTimeoutError] = []

    def promote() -> None:
        try:
            registry.promote_cas("demand_forecast", "v-a", expected_cas_seq=0)
        except RegistryLockTimeoutError as err:
            errors.append(err)

    with registry.pointer_lock("demand_forecast"):
        waiter = threading.Thread(target=promote)
        waiter.start()
        waiter.join(timeout=5)
    assert len(errors) == 1
    assert errors[0].details == {"model": "demand_forecast"}


def test_a_manifest_that_cannot_be_written_leaves_no_version(tmp_path: Path) -> None:
    registry = ModelRegistry(tmp_path)
    with pytest.raises(TypeError):
        registry.save_version("demand_forecast", "v-b", {"v": 1}, {"bad": {1, 2}})
    assert list((tmp_path / "demand_forecast" / "versions").iterdir()) == []


def test_losing_the_rename_race_is_a_version_exists_error(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    registry = ModelRegistry(tmp_path)

    def taken(self: Path, target: Path) -> Path:
        raise FileExistsError(target)

    monkeypatch.setattr(Path, "rename", taken)
    with pytest.raises(RegistryVersionExistsError):
        registry.save_version("demand_forecast", "v-c", {"v": 1}, {"algorithm": "t"})
