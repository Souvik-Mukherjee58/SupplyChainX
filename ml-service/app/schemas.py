"""Pydantic v2 request, response, health, and error envelope contracts."""

from datetime import date
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator
from pydantic.alias_generators import to_camel

from app.exceptions import UnknownForecastStatusError
from app.shared_catalog import load_shared_json

FORECAST_STATUSES: tuple[str, ...] = tuple(
    str(s) for s in load_shared_json("forecastStatuses.json")
)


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
    # H1: with a service level, the response also carries the demand quantile over the
    # protection period (lead time plus review period; horizon_days when not given).
    service_level: float | None = Field(default=None, ge=0.5, le=0.995)
    # Longest supplier lead time (365) plus longest review period (90); review R4.
    protection_days: int | None = Field(default=None, ge=1, le=455)
    # Review R6: the day the forecast is made for. Weeks without demand up to it count as zeros
    # and its incomplete week is left out. Without it, the series ends at the last sale.
    as_of: date | None = None


class LeadTimeDemandOut(CamelModel):
    """H1: the service-level quantile of demand over the protection period, and its method."""

    service_level: float
    protection_days: int
    mean: float
    quantile: float
    method: str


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
    # ok: 8+ weeks of this SKU's own history. low_history: 2-7 weeks, inputs padded with the SKU's
    # own mean. insufficient_history: under 2 weeks; no forecast is made rather than borrowing
    # another dataset's average.
    status: str = Field(json_schema_extra={"enum": list(FORECAST_STATUSES)})
    history_weeks: int = Field(ge=0)
    # G1: which method produced the forecast (the model, or a baseline the per-stratum policy
    # selected), and the SKU's demand stratum under the policy: "unclassified" without a policy
    # or a forecast. method is "none" when no forecast was made.
    method: str
    stratum: str
    # H1: null when no service level was asked for, or no forecast was made.
    lead_time_demand: LeadTimeDemandOut | None

    @field_validator("status")
    @classmethod
    def _known_status(cls, value: str) -> str:
        if value not in FORECAST_STATUSES:
            raise UnknownForecastStatusError(value)
        return value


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
