"""Write shared/fixtures/ml-feature-parity.json: seeded inputs with Python-computed features.

The backend test (backend/tests/unit/ml-feature-parity.test.js) recomputes every case with
backend/src/integrations/mlFeatureMath.js and requires agreement within 1e-12; the ML test
(tests/test_feature_parity.py) requires this file to equal a fresh export, so neither side can
drift silently. Run from ml-service/: ``python -m scripts.export_feature_parity_fixture``.
"""

import json
import random
from pathlib import Path
from typing import Any, Final

from app.feature_math import (
    anomaly_features,
    carrier_reliability,
    is_peak_month,
    supplier_on_time_rate,
)
from app.shared_catalog import shared_dir

SEED: Final[int] = 20261217
RANDOM_CASES: Final[int] = 240
MOVEMENT_TYPES: Final[tuple[str, ...]] = ("receipt", "issue", "transfer", "adjustment")
CARRIERS: Final[tuple[str, ...]] = ("SIM-EXPRESS", "SIM-FREIGHT", "SIM-COASTAL", "SIM-BACKUP-AIR")
# 2024-01-01T00:00:00Z .. 2026-12-31T23:59:59.999Z
MIN_MS: Final[int] = 1_704_067_200_000
MAX_MS: Final[int] = 1_798_761_599_999


def _anomaly_input(rng: random.Random) -> dict[str, Any]:
    history = rng.choice([0, 1, 2, 3, 5, 17, 50])
    unit_cost = rng.choice([0, 1, 3, 7, 32, 100, 12345])
    return {
        "movementType": rng.choice(MOVEMENT_TYPES),
        "quantityDelta": rng.choice([-1, 1]) * rng.randint(0, 5000),
        "unitCostPaise": rng.choice([None, rng.randint(0, 50000)]),
        "createdAtMs": rng.randint(MIN_MS, MAX_MS),
        "productUnitCostPaise": unit_cost,
        "reorderPoint": rng.choice([None, 0, rng.randint(1, 400)]),
        "priorQuantityDeltas": [rng.choice([-1, 1]) * rng.randint(0, 3000) for _ in range(history)],
    }


def _tie_inputs() -> list[dict[str, Any]]:
    """Exact binary ties at the 4th decimal (n/32, n/64), where half-even and half-up differ."""
    base = {
        "movementType": "receipt",
        "unitCostPaise": None,
        "createdAtMs": MIN_MS,
        "reorderPoint": None,
    }
    cases = []
    # History [0, 64, 0, 64] has mean 32 and population std 32, so |qty| = 32 - n gives a
    # z-score of exactly -n/32: negative ties, where half-up and half-away-from-zero differ.
    for n in (1, 3, 5, 7):
        cases.append(
            {
                **base,
                "quantityDelta": -(32 - n),
                "productUnitCostPaise": 100,
                "priorQuantityDeltas": [0, 64, 0, -64],
            }
        )
    for numerator, denominator in [(1, 32), (3, 32), (5, 64), (7, 64), (1, 64), (9, 32)]:
        cases.append(
            {
                **base,
                "quantityDelta": numerator,
                "productUnitCostPaise": denominator,
                "unitCostPaise": numerator,
                "priorQuantityDeltas": [denominator, denominator, denominator],
            }
        )
    return cases


def _anomaly_case(inputs: dict[str, Any]) -> dict[str, Any]:
    expected = anomaly_features(
        movement_type=inputs["movementType"],
        quantity_delta=inputs["quantityDelta"],
        unit_cost_paise=inputs["unitCostPaise"],
        created_at_ms=inputs["createdAtMs"],
        product_unit_cost_paise=inputs["productUnitCostPaise"],
        reorder_point=inputs["reorderPoint"],
        prior_quantity_deltas=inputs["priorQuantityDeltas"],
    )
    return {"inputs": inputs, "expected": dict(expected)}


def _delay_case(rng: random.Random) -> dict[str, Any]:
    total = rng.choice([None, 0, rng.randint(1, 640)])
    on_time = None if total is None else rng.randint(0, max(total, 0))
    carrier = rng.choice(CARRIERS)
    created = rng.randint(MIN_MS, MAX_MS)
    return {
        "inputs": {
            "onTimeDeliveries": on_time,
            "totalDeliveries": total,
            "carrierCode": carrier,
            "createdAtMs": created,
        },
        "expected": {
            "supplierOnTimeRate": supplier_on_time_rate(on_time, total),
            "carrierReliability": carrier_reliability(carrier),
            "isPeakSeason": is_peak_month(created),
        },
    }


def build_fixture() -> dict[str, Any]:
    """Deterministic fixture: same seed, same bytes."""
    rng = random.Random(SEED)
    anomaly = [_anomaly_case(_anomaly_input(rng)) for _ in range(RANDOM_CASES)]
    anomaly += [_anomaly_case(inputs) for inputs in _tie_inputs()]
    delay = [_delay_case(rng) for _ in range(RANDOM_CASES)]
    return {"seed": SEED, "tolerance": 1e-12, "anomaly": anomaly, "delay": delay}


def fixture_path() -> Path:
    """Location of the committed fixture."""
    return shared_dir() / "fixtures" / "ml-feature-parity.json"


def render(fixture: dict[str, Any]) -> str:
    """Stable JSON text for the fixture."""
    return json.dumps(fixture, indent=1, sort_keys=True) + "\n"


def main() -> None:
    """Write the fixture to shared/fixtures/."""
    path = fixture_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(render(build_fixture()), encoding="utf-8", newline="\n")
    print(f"wrote {path}")


if __name__ == "__main__":
    main()
