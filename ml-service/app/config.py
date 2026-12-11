from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    ML_INTERNAL_TOKEN: str = "dev-internal-ml-token"
    ML_REGISTRY_DIR: str = "./registry"
    ML_LOG_LEVEL: str = "INFO"

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

