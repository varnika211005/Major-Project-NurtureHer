from functools import lru_cache

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def _split_scheme(url: str) -> tuple[str, str]:
    scheme, sep, rest = url.partition("://")
    return (scheme.lower(), rest) if sep else ("", url)


def to_async_database_url(url: str) -> str:
    scheme, rest = _split_scheme(url)
    if scheme not in {"postgres", "postgresql", "postgresql+psycopg2", "postgresql+asyncpg"}:
        return url
    # asyncpg spells libpq's sslmode as ssl
    rest = rest.replace("sslmode=", "ssl=")
    return f"postgresql+asyncpg://{rest}"


def to_sync_database_url(url: str) -> str:
    scheme, rest = _split_scheme(url)
    if scheme not in {"postgres", "postgresql", "postgresql+psycopg2", "postgresql+asyncpg"}:
        return url
    rest = rest.replace("?ssl=", "?sslmode=").replace("&ssl=", "&sslmode=")
    return f"postgresql://{rest}"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    project_name: str = "NurtureHer"
    environment: str = "development"
    api_v1_prefix: str = "/api/v1"
    database_url: str = "postgresql+asyncpg://nurtureher:nurtureher@localhost:5432/nurtureher"
    sync_database_url: str = "postgresql://nurtureher:nurtureher@localhost:5432/nurtureher"
    redis_url: str = "redis://localhost:6379/0"
    celery_broker_url: str = "redis://localhost:6379/1"
    celery_result_backend: str = "redis://localhost:6379/2"
    jwt_secret_key: str = Field(default="change-me-in-production", min_length=16)
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 30
    refresh_token_expire_days: int = 7
    encryption_key: str = Field(default="change-me-32-byte-key-for-prod!!", min_length=16)
    backend_cors_origins: str = "http://localhost:3000,http://localhost:5173"
    pcos_model_path: str = "app/ml/artifacts/pcos_random_forest.pkl"
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-3.5-flash-lite"
    google_maps_api_key: str | None = None
    sms_provider: str = "twilio"
    twilio_account_sid: str | None = None
    twilio_auth_token: str | None = None
    twilio_from_number: str | None = None
    fast2sms_api_key: str | None = None
    metrics_enabled: bool = True
    # Production only: /metrics answers 404 unless requests carry "Authorization: Bearer <METRICS_TOKEN>".
    metrics_token: str | None = None
    log_level: str = "INFO"
    sentry_dsn: str | None = None
    sentry_traces_sample_rate: float = 0.05
    # Outgoing email (password reset links in production). Port 465 = implicit TLS, else STARTTLS.
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_user: str | None = None
    smtp_password: str | None = None
    smtp_from: str | None = None
    # Public URL of the frontend, used to build links in emails.
    frontend_url: str = "http://localhost:5173"
    # Per-IP limits applied to auth routes in production only (slowapi syntax, ";" separates windows).
    rate_limit_login: str = "10/minute;50/hour"
    rate_limit_forgot_password: str = "5/minute;20/hour"
    rate_limit_reset_password: str = "10/minute;30/hour"

    @model_validator(mode="after")
    def _normalize_database_urls(self) -> "Settings":
        """Accept the plain postgres:// URLs that Render, Railway and Heroku hand out.

        The app needs ``postgresql+asyncpg://`` and Alembic a sync ``postgresql://`` URL. When only
        DATABASE_URL is provided, SYNC_DATABASE_URL is derived from it. SQLite URLs are untouched.
        """
        self.database_url = to_async_database_url(self.database_url)
        if "sync_database_url" not in self.model_fields_set and "database_url" in self.model_fields_set:
            self.sync_database_url = self.database_url
        self.sync_database_url = to_sync_database_url(self.sync_database_url)
        return self

    @property
    def cors_origins(self) -> list[str]:
        return [origin.strip() for origin in self.backend_cors_origins.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
