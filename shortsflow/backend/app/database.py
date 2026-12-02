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
            if "subtitle_mode" not in job_cols:
                conn.execute(text("ALTER TABLE jobs ADD COLUMN subtitle_mode VARCHAR(16) DEFAULT 'generate'"))
            if "reframe_mode" not in job_cols:
                conn.execute(text("ALTER TABLE jobs ADD COLUMN reframe_mode VARCHAR(16) DEFAULT 'single'"))
            clip_cols = {r[1] for r in conn.execute(text("PRAGMA table_info(clips)")).fetchall()}
            if "publish_error" not in clip_cols:
                conn.execute(text("ALTER TABLE clips ADD COLUMN publish_error TEXT"))
            if "editor_state" not in clip_cols:
                conn.execute(text("ALTER TABLE clips ADD COLUMN editor_state JSON"))
            if "render_note" not in clip_cols:
                conn.execute(text("ALTER TABLE clips ADD COLUMN render_note TEXT"))
            if "tags" not in clip_cols:
                conn.execute(text("ALTER TABLE clips ADD COLUMN tags JSON DEFAULT '[]'"))
            if "seo" not in clip_cols:
                conn.execute(text("ALTER TABLE clips ADD COLUMN seo JSON"))
            settings_cols = {r[1] for r in conn.execute(text("PRAGMA table_info(automation_settings)")).fetchall()}
            if "brand_kit" not in settings_cols:
                conn.execute(text("ALTER TABLE automation_settings ADD COLUMN brand_kit JSON"))
            if "timezone" not in settings_cols:
                conn.execute(text("ALTER TABLE automation_settings ADD COLUMN timezone VARCHAR(64) DEFAULT 'UTC'"))
