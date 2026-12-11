from collections.abc import Generator
from pathlib import Path

from sqlalchemy import create_engine, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import get_settings


class Base(DeclarativeBase):
    """SQLAlchemy base for ShortsFlow models."""


def make_engine(database_url: str | None = None):
    url = database_url or get_settings().DATABASE_URL
    if url.startswith("sqlite:///"):
        db_file = Path(url.replace("sqlite:///", "", 1))
        if str(db_file) != ":memory:":
            db_file.parent.mkdir(parents=True, exist_ok=True)
    connect_args = {"check_same_thread": False} if url.startswith("sqlite") else {}
    return create_engine(url, pool_pre_ping=True, connect_args=connect_args)


engine = make_engine()
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db(target_engine=None) -> None:
    eng = target_engine or engine
    from app import models  # noqa: F401

    Base.metadata.create_all(bind=eng)
    if eng.dialect.name == "sqlite":
        with eng.begin() as conn:
            job_cols = {r[1] for r in conn.execute(text("PRAGMA table_info(jobs)")).fetchall()}
            if "is_autopilot" not in job_cols:
                conn.execute(text("ALTER TABLE jobs ADD COLUMN is_autopilot BOOLEAN DEFAULT 0"))
            if "auto_publish" not in job_cols:
                conn.execute(text("ALTER TABLE jobs ADD COLUMN auto_publish BOOLEAN DEFAULT 0"))
            if "privacy_status" not in job_cols:
                conn.execute(text("ALTER TABLE jobs ADD COLUMN privacy_status VARCHAR(16)"))
            if "source_thumbnail" not in job_cols:
                conn.execute(text("ALTER TABLE jobs ADD COLUMN source_thumbnail VARCHAR(1024)"))
            if "subtitle_mode" not in job_cols:
                conn.execute(text("ALTER TABLE jobs ADD COLUMN subtitle_mode VARCHAR(16) DEFAULT 'generate'"))
            if "reframe_mode" not in job_cols:
                conn.execute(text("ALTER TABLE jobs ADD COLUMN reframe_mode VARCHAR(16) DEFAULT 'single'"))
            clip_cols = {r[1] for r in conn.execute(text("PRAGMA table_info(clips)")).fetchall()}
            if "publish_error" not in clip_cols:
                conn.execute(text("ALTER TABLE clips ADD COLUMN publish_error TEXT"))
            if "privacy_status" not in clip_cols:
                conn.execute(text("ALTER TABLE clips ADD COLUMN privacy_status VARCHAR(16) DEFAULT 'public'"))
            if "uploaded_at" not in clip_cols:
                conn.execute(text("ALTER TABLE clips ADD COLUMN uploaded_at DATETIME"))
            if "editor_state" not in clip_cols:
                conn.execute(text("ALTER TABLE clips ADD COLUMN editor_state JSON"))
            if "render_note" not in clip_cols:
                conn.execute(text("ALTER TABLE clips ADD COLUMN render_note TEXT"))
            if "tags" not in clip_cols:
                conn.execute(text("ALTER TABLE clips ADD COLUMN tags JSON DEFAULT '[]'"))
            if "seo" not in clip_cols:
                conn.execute(text("ALTER TABLE clips ADD COLUMN seo JSON"))
            yt_cols = {r[1] for r in conn.execute(text("PRAGMA table_info(youtube_tokens)")).fetchall()}
            if "channel_id" not in yt_cols:
                conn.execute(text("ALTER TABLE youtube_tokens ADD COLUMN channel_id VARCHAR(128)"))
            if "channel_avatar" not in yt_cols:
                conn.execute(text("ALTER TABLE youtube_tokens ADD COLUMN channel_avatar VARCHAR(1024)"))
            if "channel_handle" not in yt_cols:
                conn.execute(text("ALTER TABLE youtube_tokens ADD COLUMN channel_handle VARCHAR(128)"))
            if "subscriber_count" not in yt_cols:
                conn.execute(text("ALTER TABLE youtube_tokens ADD COLUMN subscriber_count INTEGER"))
            if "video_count" not in yt_cols:
                conn.execute(text("ALTER TABLE youtube_tokens ADD COLUMN video_count INTEGER"))
            if "scopes" not in yt_cols:
                conn.execute(text("ALTER TABLE youtube_tokens ADD COLUMN scopes JSON DEFAULT '[]'"))
            if "token_valid" not in yt_cols:
                conn.execute(text("ALTER TABLE youtube_tokens ADD COLUMN token_valid BOOLEAN DEFAULT 1"))
            settings_cols = {r[1] for r in conn.execute(text("PRAGMA table_info(automation_settings)")).fetchall()}
            if "auto_titles" not in settings_cols:
                conn.execute(text("ALTER TABLE automation_settings ADD COLUMN auto_titles BOOLEAN DEFAULT 1"))
            if "auto_descriptions" not in settings_cols:
                conn.execute(text("ALTER TABLE automation_settings ADD COLUMN auto_descriptions BOOLEAN DEFAULT 1"))
            if "auto_captions" not in settings_cols:
                conn.execute(text("ALTER TABLE automation_settings ADD COLUMN auto_captions BOOLEAN DEFAULT 1"))
            if "auto_upload" not in settings_cols:
                conn.execute(text("ALTER TABLE automation_settings ADD COLUMN auto_upload BOOLEAN DEFAULT 0"))
            if "auto_schedule" not in settings_cols:
                conn.execute(text("ALTER TABLE automation_settings ADD COLUMN auto_schedule BOOLEAN DEFAULT 1"))
            if "default_privacy" not in settings_cols:
                conn.execute(text("ALTER TABLE automation_settings ADD COLUMN default_privacy VARCHAR(16) DEFAULT 'public'"))
            if "daily_time_slots" not in settings_cols:
                conn.execute(text("ALTER TABLE automation_settings ADD COLUMN daily_time_slots JSON DEFAULT '[\"10:00\", \"16:00\", \"20:00\"]'"))
            if "preferred_days" not in settings_cols:
                conn.execute(text("ALTER TABLE automation_settings ADD COLUMN preferred_days JSON DEFAULT '[0, 1, 2, 3, 4, 5, 6]'"))
            if "brand_kit" not in settings_cols:
                conn.execute(text("ALTER TABLE automation_settings ADD COLUMN brand_kit JSON"))
            if "timezone" not in settings_cols:
                conn.execute(text("ALTER TABLE automation_settings ADD COLUMN timezone VARCHAR(64) DEFAULT 'UTC'"))
