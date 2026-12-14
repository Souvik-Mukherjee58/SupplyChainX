"""Pydantic v2 request, response, health, and error envelope contracts."""

from datetime import date
from typing import Any

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel


class CamelModel(BaseModel):
    """Base schema serializing snake_case fields to camelCase JSON keys."""

    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
    )


class ApiErrorDetail(CamelModel):
    """Structured error payload matching the Node backend envelope."""

    code: str
    message: str
    details: dict[str, Any] | list[Any] = Field(default_factory=dict)


class ApiErrorResponse(CamelModel):
    """Shared API error envelope matching backend ResponseEnvelope."""

    success: bool = False
    data: None = None
    error: ApiErrorDetail
    meta: dict[str, Any] = Field(default_factory=dict)


class HealthResponse(BaseModel):
    """Health check payload reporting active loaded model versions."""

    status: str
    active_models: dict[str, str]


class HistoryPoint(CamelModel):
    """Single historical daily observation for demand forecasting."""

    date: date
    quantity: int = Field(..., ge=0)


class ForecastRequest(CamelModel):
    """Request payload for SKU demand forecasting."""

    sku: str = Field(..., min_length=1, max_length=64)
    horizon_days: int = Field(default=14, ge=1, le=60)
    history: list[HistoryPoint] = Field(default_factory=list)


class ForecastPoint(CamelModel):
    """Predicted weekly/step forecast with 80% interval bounds."""

    date: date
    predicted_qty: float
    lower_bound: float
    upper_bound: float


class FeatureContribution(CamelModel):
    """Per-feature linear or tree-approximated prediction contribution."""

    feature: str
    value: float
    contribution: float


class ForecastResponse(CamelModel):
    """Demand forecast inference response with bounds, metrics, and explanations."""

    sku: str
    horizon_days: int
    granularity: str
    model_name: str
    model_version: str
    algorithm: str
    is_baseline: bool
    metrics: dict[str, float]
    total_predicted_qty: float
    forecast: list[ForecastPoint]
    feature_contributions: list[FeatureContribution]


class DeliveryDelayRequest(CamelModel):
    """Request payload for shipment delivery delay risk classification."""

    lead_time_days: int = Field(..., ge=1, le=365)
    distance_km: int = Field(..., ge=1, le=30000)
    carrier_reliability: float = Field(..., ge=0.0, le=1.0)
    supplier_on_time_rate: float = Field(..., ge=0.0, le=1.0)
    order_qty: int = Field(..., ge=1)
    order_value_paise: int = Field(..., ge=0)
    is_peak_season: int = Field(default=0, ge=0, le=1)
    weather_risk_score: float = Field(default=0.2, ge=0.0, le=1.0)


class DeliveryDelayResponse(CamelModel):
    """Delivery delay classification response with feature attributions."""

    delayed_probability: float
    predicted_delayed: bool
    risk_level: str
    model_name: str
    model_version: str
    algorithm: str
    is_baseline: bool
    is_synthetic_data: bool
    dataset_label: str
    metrics: dict[str, float]
    feature_contributions: list[FeatureContribution]


class AnomalyRequest(CamelModel):
    """Request payload for inventory movement anomaly detection."""

    abs_qty: float = Field(..., ge=0.0)
    qty_to_avg_ratio: float = Field(..., ge=0.0)
    qty_z_vs_product: float
    is_negative_adjustment: int = Field(default=0, ge=0, le=1)
    hour_of_day: int = Field(default=12, ge=0, le=23)
    unit_cost_ratio: float = Field(default=1.0, ge=0.0)


class AnomalyResponse(CamelModel):
    """Inventory anomaly detection response with severity and feature attributions."""

    is_anomaly: bool
    anomaly_score: float
    severity: str
    model_name: str
    model_version: str
    algorithm: str
    is_baseline: bool
    is_synthetic_data: bool
    dataset_label: str
    metrics: dict[str, float]
    feature_contributions: list[FeatureContribution]
