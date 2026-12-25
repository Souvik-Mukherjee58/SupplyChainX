"""Typed runtime configuration loaded cleanly via pydantic-settings."""

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime settings for SupplyChainX ML service."""

    # F25: no built-in token. Without ML_INTERNAL_TOKEN every inference call is refused.
    ml_internal_token: str = Field(
        default="",
        validation_alias=AliasChoices("ML_INTERNAL_TOKEN", "ml_internal_token"),
    )
    ml_registry_dir: str = Field(
        default="./registry",
        validation_alias=AliasChoices("ML_REGISTRY_DIR", "ml_registry_dir"),
    )
    metrics_token: str = Field(
        default="",
        validation_alias=AliasChoices("METRICS_TOKEN", "metrics_token"),
    )
    ml_log_level: str = Field(
        default="INFO",
        validation_alias=AliasChoices("ML_LOG_LEVEL", "ml_log_level"),
    )

    model_config = SettingsConfigDict(
        env_file=".env",
        extra="ignore",
        populate_by_name=True,
    )


def get_settings() -> Settings:
    """Create a validated Settings instance from environment."""
    return Settings()
