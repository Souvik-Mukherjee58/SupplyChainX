"""Export Pydantic /v1 request/response JSON schemas so the backend can prove Zod parity.

Usage (from ml-service/): python -m scripts.export_contract_schemas
Writes shared/ml-pydantic-contracts.json.
"""

import json
from pathlib import Path
from typing import Any

from pydantic import BaseModel

from app.schemas import (
    AnomalyRequest,
    AnomalyResponse,
    DeliveryDelayRequest,
    DeliveryDelayResponse,
    ForecastRequest,
    ForecastResponse,
)

OUTPUT_PATH = Path(__file__).resolve().parents[2] / "shared" / "ml-pydantic-contracts.json"

CONTRACTS: dict[str, tuple[str, type[BaseModel], type[BaseModel]]] = {
    "forecast": ("/v1/forecast", ForecastRequest, ForecastResponse),
    "delivery_delay": ("/v1/predict/delivery-delay", DeliveryDelayRequest, DeliveryDelayResponse),
    "inventory_anomaly": ("/v1/predict/inventory-anomaly", AnomalyRequest, AnomalyResponse),
}


def build_contracts() -> dict[str, Any]:
    """Requests use validation mode (what ML accepts); responses serialization (what it emits)."""
    return {
        name: {
            "endpoint": endpoint,
            "request": request.model_json_schema(by_alias=True, mode="validation"),
            "response": response.model_json_schema(by_alias=True, mode="serialization"),
        }
        for name, (endpoint, request, response) in CONTRACTS.items()
    }


def render_contracts() -> str:
    """Serialize deterministically so a stale committed file is a plain text diff."""
    return json.dumps(build_contracts(), indent=2, sort_keys=True) + "\n"


def main() -> None:
    """Write the generated contract file."""
    OUTPUT_PATH.write_text(render_contracts(), encoding="utf-8")


if __name__ == "__main__":
    main()
