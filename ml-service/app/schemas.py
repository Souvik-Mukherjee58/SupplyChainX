from datetime import date
from pydantic import BaseModel, Field


class HistoryPoint(BaseModel):
    date: date
    quantity: int = Field(..., ge=0)


class ForecastRequest(BaseModel):
    sku: str = Field(..., min_length=1, max_length=64)
    horizonDays: int = Field(default=14, ge=1, le=60)
    history: list[HistoryPoint] = Field(default_factory=list)


class ForecastPoint(BaseModel):
    date: date
    predictedQty: float
    lowerBound: float
    upperBound: float


class FeatureContribution(BaseModel):
    feature: str
    value: float
    contribution: float


class ForecastResponse(BaseModel):
    sku: str
    horizonDays: int
    granularity: str
    modelName: str
    modelVersion: str
    algorithm: str
    isBaseline: bool
    metrics: dict[str, float]
    totalPredictedQty: float
    forecast: list[ForecastPoint]
    featureContributions: list[FeatureContribution]


class DeliveryDelayRequest(BaseModel):
    leadTimeDays: int = Field(..., ge=1, le=365)
    distanceKm: int = Field(..., ge=1, le=30000)
    carrierReliability: float = Field(..., ge=0.0, le=1.0)
    supplierOnTimeRate: float = Field(..., ge=0.0, le=1.0)
    orderQty: int = Field(..., ge=1)
    orderValuePaise: int = Field(..., ge=0)
    isPeakSeason: int = Field(default=0, ge=0, le=1)
    weatherRiskScore: float = Field(default=0.2, ge=0.0, le=1.0)


class DeliveryDelayResponse(BaseModel):
    delayedProbability: float
    predictedDelayed: bool
    riskLevel: str
    modelName: str
    modelVersion: str
    algorithm: str
    isBaseline: bool
    isSyntheticData: bool
    datasetLabel: str
    metrics: dict[str, float]
    featureContributions: list[FeatureContribution]


class AnomalyRequest(BaseModel):
    absQty: float = Field(..., ge=0.0)
    qtyToAvgRatio: float = Field(..., ge=0.0)
    qtyZVsProduct: float
    isNegativeAdjustment: int = Field(default=0, ge=0, le=1)
    hourOfDay: int = Field(default=12, ge=0, le=23)
    unitCostRatio: float = Field(default=1.0, ge=0.0)


class AnomalyResponse(BaseModel):
    isAnomaly: bool
    anomalyScore: float
    severity: str
    modelName: str
    modelVersion: str
    algorithm: str
    isBaseline: bool
    isSyntheticData: bool
    datasetLabel: str
    metrics: dict[str, float]
    featureContributions: list[FeatureContribution]

