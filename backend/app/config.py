from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables / .env."""

    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_NAME: str = "ClipForge"
    DEBUG: bool = False

    # Database & Queue
    DATABASE_URL: str = "postgresql+psycopg://clipforge:clipforge_secret@postgres:5432/clipforge"
    REDIS_URL: str = "redis://redis:6379/0"
    LOCAL_BACKGROUND_DISPATCH: bool = False

    # Storage
    STORAGE_BACKEND: Literal["local", "s3"] = "local"
    STORAGE_DIR: str = "/storage"
    S3_ENDPOINT_URL: str = ""
    S3_ACCESS_KEY_ID: str = ""
    S3_SECRET_ACCESS_KEY: str = ""
    S3_BUCKET_NAME: str = "clipforge"
    S3_REGION: str = "auto"

    # AI & Video APIs
    ANTHROPIC_API_KEY: str = ""
    CLAUDE_VIRAL_MODEL: str = "claude-sonnet-5-5"
    CLAUDE_FAST_MODEL: str = "claude-haiku-5-5"
    PEXELS_API_KEY: str = ""
    HF_TOKEN: str = ""

    # Whisper & Encoding
    WHISPER_MODEL: str = "large-v3-turbo"
    WHISPER_DEVICE: str = "auto"
    FFMPEG_HWACCEL: str = "auto"

    # Embeddings
    EMBEDDING_DIM: int = 384
    EMBEDDING_MODEL: str = "all-MiniLM-L6-v2"

    # YouTube OAuth
    YOUTUBE_CLIENT_ID: str = ""
    YOUTUBE_CLIENT_SECRET: str = ""
    YOUTUBE_REDIRECT_URI: str = "http://localhost:8000/api/oauth/youtube/callback"

    # CORS
    CORS_ORIGINS: str = "http://localhost:3005,http://127.0.0.1:3005,http://localhost:3000,http://127.0.0.1:3000"

    @property
    def storage_root(self) -> Path:
        return Path(self.STORAGE_DIR)

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.CORS_ORIGINS.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
