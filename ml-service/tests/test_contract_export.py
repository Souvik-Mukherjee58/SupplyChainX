"""The committed Pydantic contract export must match the live models (run scripts/export_contract_schemas.py)."""

from scripts.export_contract_schemas import CONTRACTS, OUTPUT_PATH, build_contracts, render_contracts


def test_committed_pydantic_contract_export_is_current() -> None:
    committed = OUTPUT_PATH.read_text(encoding="utf-8").replace("\r\n", "\n")
    assert committed == render_contracts()


def test_export_covers_every_v1_inference_endpoint() -> None:
    contracts = build_contracts()
    assert set(contracts) == {"forecast", "delivery_delay", "inventory_anomaly"}
    for name, (endpoint, _req, _resp) in CONTRACTS.items():
        assert contracts[name]["endpoint"] == endpoint
        assert endpoint.startswith("/v1/")
        assert contracts[name]["request"]["type"] == "object"
        assert contracts[name]["response"]["required"]


def test_request_defaults_are_optional_and_responses_fully_required() -> None:
    forecast = build_contracts()["forecast"]
    assert "horizonDays" not in forecast["request"]["required"]
    assert set(forecast["response"]["required"]) == set(forecast["response"]["properties"])
