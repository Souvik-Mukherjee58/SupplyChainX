"""H5 / audit A16: registry promotion is an atomic compare-and-swap, and versions are immutable.

Two promotions from the same pointer sequence must not both succeed: exactly one wins, the other
gets a CAS conflict. Saving a version that already exists is refused, so a promoted artifact (and
the SHA-256 it was verified with) can never be replaced in place.
"""

import pickle
import threading
from pathlib import Path
from typing import Any

import pytest

from app.registry import ModelRegistry, RegistryCasError, RegistryIntegrityError

MODEL = "demand_forecast"


def _save(registry: ModelRegistry, version: str, value: int = 1) -> None:
    registry.save_version(MODEL, version, {"value": value}, {"algorithm": "test"})


def _race(registry: ModelRegistry, seq: int) -> list[Any]:
    """Promote v-a and v-b at the same moment from the same sequence; each outcome."""
    barrier = threading.Barrier(2)
    outcomes: list[Any] = []

    def promote(version: str) -> None:
        barrier.wait()
        try:
            outcomes.append(registry.promote_cas(MODEL, version, expected_cas_seq=seq))
        except RegistryCasError as err:
            outcomes.append(err)

    threads = [threading.Thread(target=promote, args=(v,)) for v in ("v-a", "v-b")]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    return outcomes


def test_concurrent_promotions_from_one_sequence_have_exactly_one_winner(tmp_path: Path) -> None:
    for attempt in range(5):
        registry = ModelRegistry(tmp_path / f"r{attempt}")
        _save(registry, "v-a")
        _save(registry, "v-b")
        seq = registry.get_pointer(MODEL)["cas_seq"]
        outcomes = _race(registry, seq)
        winners = [o for o in outcomes if isinstance(o, dict)]
        losers = [o for o in outcomes if isinstance(o, RegistryCasError)]
        assert len(winners) == 1
        assert len(losers) == 1
        pointer = registry.get_pointer(MODEL)
        assert pointer["cas_seq"] == seq + 1
        assert pointer["active_version"] == winners[0]["active_version"]


def test_a_promotion_waits_for_a_held_lock_and_then_sees_the_new_sequence(tmp_path: Path) -> None:
    registry = ModelRegistry(tmp_path)
    _save(registry, "v-a")
    with registry.pointer_lock(MODEL):
        holder = threading.Thread(
            target=lambda: registry.promote_cas(MODEL, "v-a", expected_cas_seq=0)
        )
        holder.start()
        holder.join(timeout=0.2)
        # Still waiting on the lock: the pointer has not moved.
        assert holder.is_alive()
        assert registry.get_pointer(MODEL)["cas_seq"] == 0
    holder.join(timeout=5)
    assert registry.get_pointer(MODEL)["cas_seq"] == 1


def test_saving_an_existing_version_is_refused_and_leaves_it_unchanged(tmp_path: Path) -> None:
    registry = ModelRegistry(tmp_path)
    _save(registry, "v-1", value=1)
    before = registry.verify_version(MODEL, "v-1")
    with pytest.raises(RegistryIntegrityError) as err:
        _save(registry, "v-1", value=2)
    assert err.value.details == {"model": MODEL, "version": "v-1"}
    after = registry.verify_version(MODEL, "v-1")
    assert after["sha256"] == before["sha256"]
    registry.promote_cas(MODEL, "v-1", expected_cas_seq=0)
    artifact, _ = registry.load_active(MODEL)
    assert artifact == {"value": 1}


def test_a_lock_file_that_looks_stale_does_not_let_a_second_holder_in(tmp_path: Path) -> None:
    """Review R11: a holder's lock is never removed by a waiter, however old its file looks."""
    import os
    import time

    registry = ModelRegistry(tmp_path)
    _save(registry, "v-a")
    lock_path = tmp_path / MODEL / "active.lock"
    with registry.pointer_lock(MODEL):
        old = time.time() - 3600
        os.utime(lock_path, (old, old))
        waiter = threading.Thread(
            target=lambda: registry.promote_cas(MODEL, "v-a", expected_cas_seq=0)
        )
        waiter.start()
        waiter.join(timeout=0.3)
        assert waiter.is_alive()
        assert registry.get_pointer(MODEL)["cas_seq"] == 0
    waiter.join(timeout=5)
    assert registry.get_pointer(MODEL)["cas_seq"] == 1


def test_a_lock_file_left_by_a_crashed_holder_does_not_block(tmp_path: Path) -> None:
    """A lock file on disk with no live holder is not a lock."""
    registry = ModelRegistry(tmp_path)
    _save(registry, "v-a")
    (tmp_path / MODEL).mkdir(parents=True, exist_ok=True)
    (tmp_path / MODEL / "active.lock").write_text("left behind")
    registry.promote_cas(MODEL, "v-a", expected_cas_seq=0)
    assert registry.get_pointer(MODEL)["active_version"] == "v-a"


def test_a_save_that_fails_part_way_leaves_the_version_free(tmp_path: Path) -> None:
    """Review R12: a failed save does not block that version for good."""
    registry = ModelRegistry(tmp_path)
    # A lambda cannot be pickled: the save fails while writing the artifact.
    with pytest.raises((AttributeError, TypeError, pickle.PicklingError)):
        registry.save_version(MODEL, "v-9", lambda: None, {"algorithm": "test"})
    _save(registry, "v-9", value=9)
    registry.promote_cas(MODEL, "v-9", expected_cas_seq=0)
    loaded, meta = registry.load_active(MODEL)
    assert loaded == {"value": 9}
    assert meta["version"] == "v-9"
    leftovers = [p.name for p in (tmp_path / MODEL / "versions").iterdir() if p.name != "v-9"]
    assert leftovers == []
