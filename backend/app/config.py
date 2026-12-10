from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """Runtime configuration. Everything is local by default."""

    model_config = SettingsConfigDict(
        env_file=str(ROOT_DIR / ".env"),
        env_prefix="CAMPIQ_",
        extra="ignore",
    )

    app_name: str = "CampusIQ"
    app_version: str = "1.0.0"
    data_dir: Path = ROOT_DIR / "data"
    database_url: str | None = None
    frontend_dist: Path = ROOT_DIR / "frontend" / "dist"
    max_upload_mb: int = 20
    max_backup_mb: int = 1024
    max_import_rows: int = 50000
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    environment: str = "production"
    admin_username: str | None = None
    admin_password: str | None = None
    session_ttl_hours: int = Field(default=12, ge=1, le=168)
    cookie_secure: bool = False
    account_session_ttl_hours: int = Field(default=168, ge=1, le=720)
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_username: str | None = None
    smtp_password: str | None = None
    smtp_from: str | None = None
    public_app_url: str = "http://127.0.0.1:8000"
    google_client_id: str | None = None
    google_client_secret: str | None = None
    google_redirect_uri: str | None = None

    @property
    def database_path(self) -> Path | None:
        if self.database_url and self.database_url.startswith("sqlite:///"):
            return Path(self.database_url.replace("sqlite:///", "", 1))
        if self.database_url and not self.database_url.startswith("sqlite:"):
            return None
        return self.data_dir / "campiq.db"

    @property
    def resolved_database_url(self) -> str:
        if self.database_url:
            if self.database_url.startswith("postgres://"):
                return self.database_url.replace("postgres://", "postgresql+psycopg://", 1)
            if self.database_url.startswith("postgresql://"):
                return self.database_url.replace("postgresql://", "postgresql+psycopg://", 1)
            return self.database_url
        return f"sqlite:///{self.database_path}"

    @property
    def uploads_dir(self) -> Path:
        return self.data_dir / "uploads"

    @property
    def backups_dir(self) -> Path:
        return self.data_dir / "backups"

    @property
    def allowed_origins(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    def ensure_dirs(self) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.uploads_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.backups_dir.mkdir(mode=0o700, parents=True, exist_ok=True)


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
