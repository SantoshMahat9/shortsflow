from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

# shortsflow/storage, resolved from this file so defaults work on any machine / checkout path.
_DEFAULT_STORAGE = (Path(__file__).resolve().parents[2] / "storage").as_posix()


class Settings(BaseSettings):
    """Application settings loaded from .env."""

    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_NAME: str = "ShortsFlow"

    DATABASE_URL: str = f"sqlite:///{_DEFAULT_STORAGE}/shortsflow.db"
    STORAGE_DIR: str = _DEFAULT_STORAGE
    WATCH_DIR: str = f"{_DEFAULT_STORAGE}/watch"
    REDIS_URL: str = "redis://localhost:6379/0"
    LOCAL_BACKGROUND_DISPATCH: bool = True

    ANTHROPIC_API_KEY: str = ""
    GROQ_API_KEY: str = ""
    CLAUDE_MODEL: str = "claude-sonnet-5-5"

    TRANSCRIBE_BACKEND: Literal["groq", "local"] = "groq"
    LOCAL_WHISPER_MODEL: str = "base"

    # Transcript search: "auto" uses a local ONNX embedding model (fastembed, ~67MB download on first
    # use, cached in STORAGE_DIR/models) and falls back to keyword hashing; "hash" skips the model.
    SEARCH_EMBEDDINGS: Literal["auto", "hash"] = "auto"
    EMBEDDING_MODEL: str = "BAAI/bge-small-en-v1.5"

    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""
    GOOGLE_REDIRECT_URI: str = "http://localhost:8010/api/youtube/oauth/callback"

    CORS_ORIGINS: str = "http://localhost:3010,http://127.0.0.1:3010"

    # Clips rendered at the same time. 0 = automatic (2-4). Set 1 on small cloud servers: containers often
    # see all of the host's CPUs, and several FFmpeg renders at once can run out of memory.
    RENDER_WORKERS: int = 0

    # Login. Leave APP_PASSWORD empty to create the password in the app (from a browser on this PC);
    # set it on servers. SESSION_SECRET keeps logins valid across restarts where the database is not kept.
    # AUTH_ENABLED=false turns the login off entirely: only for the test suite, never on a reachable server.
    AUTH_ENABLED: bool = True
    APP_PASSWORD: str = ""
    SESSION_SECRET: str = ""

    @property
    def storage_root(self) -> Path:
        p = Path(self.STORAGE_DIR)
        p.mkdir(parents=True, exist_ok=True)
        return p

    def resolve_path(self, path_str: str | None) -> Path:
        """Resolve a stored path: absolute paths (local_path / autopilot jobs) as-is, else relative to storage."""
        p = Path(path_str or "")
        return p if p.is_absolute() else (self.storage_root / p)

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
