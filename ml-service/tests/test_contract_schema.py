from datetime import date, timedelta
import json
from pathlib import Path
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from tests.test_api import seed_all_three_models

SCHEMA_PATH = Path(__file__).resolve().parents[2] / "shared" / "ml-contracts.schema.json"

TYPE_MAP = {
    "string": str,
    "number": (int, float),
    "boolean": bool,
    "object": dict,
    "array": list,
}


def _assert_matches_contract(payload: dict, spec: dict):
    for field in spec["responseRequired"]:
        assert field in payload, f"Missing required response field {field}"
        expected_type = TYPE_MAP[spec["responseTypes"][field]]
        assert isinstance(payload[field], expected_type), f"Field {field} has wrong type {type(payload[field])}"
        if expected_type is (int, float):
            assert not isinstance(payload[field], bool)


def test_ml_endpoints_conform_to_shared_contract_schema(tmp_path: Path):
    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))["contracts"]
    seed_all_three_models(tmp_path)
    app = create_app(Settings(ML_REGISTRY_DIR=str(tmp_path), ML_INTERNAL_TOKEN="contract-secret"))

    with TestClient(app) as client:
        headers = {"X-Internal-Token": "contract-secret"}

        fc_req = {
            "sku": "SKU-CONTRACT",
            "horizonDays": 14,
            "history": [{"date": (date(2026, 10, 1) + timedelta(days=i)).isoformat(), "quantity": 10} for i in range(40)],
        }
        assert all(k in fc_req for k in schema["forecast"]["requestRequired"])
        fc_res = client.post(schema["forecast"]["endpoint"], headers=headers, json=fc_req)
        assert fc_res.status_code == 200
        _assert_matches_contract(fc_res.json(), schema["forecast"])

        dd_req = {
            "leadTimeDays": 5,
            "distanceKm": 600,
            "carrierReliability": 0.9,
            "supplierOnTimeRate": 0.9,
            "orderQty": 40,
            "orderValuePaise": 80000,
            "isPeakSeason": 0,
            "weatherRiskScore": 0.2,
        }
        assert all(k in dd_req for k in schema["delivery_delay"]["requestRequired"])
        dd_res = client.post(schema["delivery_delay"]["endpoint"], headers=headers, json=dd_req)
        assert dd_res.status_code == 200
        _assert_matches_contract(dd_res.json(), schema["delivery_delay"])

        an_req = {
            "absQty": 250.0,
            "qtyToAvgRatio": 8.0,
            "qtyZVsProduct": 6.5,
            "isNegativeAdjustment": 1,
            "hourOfDay": 2,
            "unitCostRatio": 1.0,
        }
        assert all(k in an_req for k in schema["inventory_anomaly"]["requestRequired"])
        an_res = client.post(schema["inventory_anomaly"]["endpoint"], headers=headers, json=an_req)
        assert an_res.status_code == 200
        _assert_matches_contract(an_res.json(), schema["inventory_anomaly"])

