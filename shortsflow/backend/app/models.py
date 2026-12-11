from datetime import datetime, timezone
import uuid

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _uuid() -> str:
    return str(uuid.uuid4())


class AppAuth(Base):
    """Single row: the owner's password hash (scrypt) and the key that signs login sessions."""

    __tablename__ = "app_auth"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    session_secret: Mapped[str] = mapped_column(String(128), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class TranscriptCache(Base):
    """Caches word-level transcription keyed by (file_sha256, language) so re-runs skip Whisper."""

    __tablename__ = "transcript_cache"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    file_sha256: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    language: Mapped[str] = mapped_column(String(16), default="en", index=True)
    backend_used: Mapped[str] = mapped_column(String(32), default="groq")
    words: Mapped[list] = mapped_column(JSON, default=list)
    segments: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class YouTubeToken(Base):
    """Stores YouTube Data API v3 OAuth2 credentials and channel profile."""

    __tablename__ = "youtube_tokens"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    channel_title: Mapped[str] = mapped_column(String(255), default="Connected YouTube Channel")
    channel_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    channel_avatar: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    channel_handle: Mapped[str | None] = mapped_column(String(128), nullable=True)
    subscriber_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    video_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    scopes: Mapped[list] = mapped_column(JSON, default=list)
    token_valid: Mapped[bool] = mapped_column(Boolean, default=True)
    credentials_json: Mapped[str] = mapped_column(Text, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)


class AutomationSettings(Base):
    """Stores automation switches, daily posting limits, time slots, and Brand Kit."""

    __tablename__ = "automation_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    daily_post_limit: Mapped[int] = mapped_column(Integer, default=3)
    autopilot_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    review_first: Mapped[bool] = mapped_column(Boolean, default=True)
    auto_titles: Mapped[bool] = mapped_column(Boolean, default=True)
    auto_descriptions: Mapped[bool] = mapped_column(Boolean, default=True)
    auto_captions: Mapped[bool] = mapped_column(Boolean, default=True)
    auto_upload: Mapped[bool] = mapped_column(Boolean, default=False)
    auto_schedule: Mapped[bool] = mapped_column(Boolean, default=True)
    default_privacy: Mapped[str] = mapped_column(String(16), default="public")
    watch_dir: Mapped[str] = mapped_column(String(512), default="")
    default_num_clips: Mapped[int] = mapped_column(Integer, default=5)
    default_clip_length: Mapped[str] = mapped_column(String(16), default="30-60s")
    default_caption_template: Mapped[str] = mapped_column(String(32), default="hormozi")
    default_language: Mapped[str] = mapped_column(String(16), default="en")
    default_publish_hour: Mapped[int] = mapped_column(Integer, default=15)
    daily_time_slots: Mapped[list] = mapped_column(JSON, default=lambda: ["10:00", "16:00", "20:00"])
    preferred_days: Mapped[list] = mapped_column(JSON, default=lambda: [0, 1, 2, 3, 4, 5, 6])
    brand_kit: Mapped[dict | None] = mapped_column(JSON, nullable=True)  # None until the user saves one
    # IANA zone (e.g. "Asia/Kathmandu"): daily post limits and Autopilot slots use this calendar day/hour.
    timezone: Mapped[str] = mapped_column(String(64), default="UTC")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)


class AutopilotRun(Base):
    """Tracks files ingested from watched folder to prevent duplicate processing."""

    __tablename__ = "autopilot_runs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    file_path: Mapped[str] = mapped_column(String(1024), unique=True, nullable=False)
    job_id: Mapped[str] = mapped_column(String(36), nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="INGESTED")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class Job(Base):
    __tablename__ = "jobs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    title: Mapped[str] = mapped_column(String(255), nullable=False, default="Untitled Video")
    source_type: Mapped[str] = mapped_column(String(32), nullable=False)  # upload | local_path | url | autopilot
    source_input: Mapped[str] = mapped_column(String(1024), default="")
    video_path: Mapped[str | None] = mapped_column(String(512), nullable=True)
    audio_path: Mapped[str | None] = mapped_column(String(512), nullable=True)
    file_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    duration_sec: Mapped[float | None] = mapped_column(Float, nullable=True)
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)

    num_clips: Mapped[int] = mapped_column(Integer, default=5)
    clip_length: Mapped[str] = mapped_column(String(16), default="30-60s")
    caption_template: Mapped[str] = mapped_column(String(32), default="hormozi")
    language: Mapped[str] = mapped_column(String(16), default="en")
    # generate: add captions | replace: blur burned-in captions, then add new | original: keep source captions
    subtitle_mode: Mapped[str] = mapped_column(String(16), default="generate")
    # Default layout for this job's clips: single (face tracking) | gaming | split | fit
    reframe_mode: Mapped[str] = mapped_column(String(16), default="single")

    status: Mapped[str] = mapped_column(String(32), default="PENDING", index=True)
    stage: Mapped[str] = mapped_column(String(64), default="queued")
    progress_pct: Mapped[int] = mapped_column(Integer, default=0)
    message: Mapped[str] = mapped_column(String(512), default="Queued...")
    failed_stage: Mapped[str | None] = mapped_column(String(64), nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    transcript_cached: Mapped[bool] = mapped_column(Boolean, default=False)
    is_autopilot: Mapped[bool] = mapped_column(Boolean, default=False)
    auto_publish: Mapped[bool] = mapped_column(Boolean, default=False)
    privacy_status: Mapped[str | None] = mapped_column(String(16), nullable=True)
    source_thumbnail: Mapped[str | None] = mapped_column(String(1024), nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)

    clips: Mapped[list["Clip"]] = relationship(
        back_populates="job", cascade="all, delete-orphan", order_by="Clip.rank"
    )


class Clip(Base):
    __tablename__ = "clips"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    job_id: Mapped[str] = mapped_column(String(36), ForeignKey("jobs.id", ondelete="CASCADE"), index=True)
    rank: Mapped[int] = mapped_column(Integer, default=1)
    start_sec: Mapped[float] = mapped_column(Float, nullable=False)
    end_sec: Mapped[float] = mapped_column(Float, nullable=False)
    virality_score: Mapped[int] = mapped_column(Integer, default=80)
    hook_title: Mapped[str] = mapped_column(String(160), default="Wait for this...")
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="")
    hashtags: Mapped[list] = mapped_column(JSON, default=list)
    tags: Mapped[list] = mapped_column(JSON, default=list)  # YouTube search tags (separate from hashtags)
    seo: Mapped[dict | None] = mapped_column(JSON, nullable=True)  # last SEO suggestions (services/seo.py)
    reason: Mapped[str] = mapped_column(Text, default="")
    caption_template: Mapped[str] = mapped_column(String(32), default="hormozi")
    words: Mapped[list] = mapped_column(JSON, default=list)
    editor_state: Mapped[dict | None] = mapped_column(JSON, default=dict, nullable=True)

    status: Mapped[str] = mapped_column(String(32), default="PENDING")  # PENDING | RENDERING | READY | APPROVED | FAILED
    approved: Mapped[bool] = mapped_column(Boolean, default=False)
    video_path: Mapped[str | None] = mapped_column(String(512), nullable=True)
    thumbnail_path: Mapped[str | None] = mapped_column(String(512), nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    render_note: Mapped[str | None] = mapped_column(Text, nullable=True)  # e.g. what replace-captions did

    scheduled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    youtube_video_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    publish_status: Mapped[str | None] = mapped_column(String(32), nullable=True)  # SCHEDULED | PUBLISHED | FAILED
    privacy_status: Mapped[str] = mapped_column(String(16), default="public")
    uploaded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    publish_error: Mapped[str | None] = mapped_column(Text, nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    job: Mapped["Job"] = relationship(back_populates="clips")


class Notification(Base):
    """Stores pipeline, upload, and error notifications for the dashboard."""

    __tablename__ = "notifications"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    kind: Mapped[str] = mapped_column(String(16), default="info")  # info | success | warning | error
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    message: Mapped[str] = mapped_column(Text, default="")
    job_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    clip_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    read: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, index=True)
