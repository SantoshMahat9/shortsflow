from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from .env."""

    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_NAME: str = "ShortsFlow"

    DATABASE_URL: str = "sqlite:///d:/HookPulse/shortsflow/storage/shortsflow.db"
    STORAGE_DIR: str = "d:/HookPulse/shortsflow/storage"
    WATCH_DIR: str = "d:/HookPulse/shortsflow/storage/watch"
    REDIS_URL: str = "redis://localhost:6379/0"
    LOCAL_BACKGROUND_DISPATCH: bool = True

    ANTHROPIC_API_KEY: str = ""
    GROQ_API_KEY: str = ""
    CLAUDE_MODEL: str = "claude-sonnet-5-5"

    TRANSCRIBE_BACKEND: Literal["groq", "local"] = "groq"
    LOCAL_WHISPER_MODEL: str = "base"

    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""
    GOOGLE_REDIRECT_URI: str = "http://localhost:8010/api/youtube/oauth/callback"

    CORS_ORIGINS: str = "http://localhost:3010,http://127.0.0.1:3010"

    @property
    def storage_root(self) -> Path:
        p = Path(self.STORAGE_DIR)
        p.mkdir(parents=True, exist_ok=True)
        return p

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
