from datetime import datetime
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, Field, field_validator

CaptionTemplateId = Literal["hormozi", "karaoke", "beast", "box", "clean"]
ClipLengthPreset = Literal["15s", "30s", "45s", "60s", "<30s", "30-60s", "60-90s", "auto"]
PrivacyStatus = Literal["public", "unlisted", "private"]
# 'generate' and 'replace' both hide captions already in the video; 'original' keeps them and adds none.
SubtitleMode = Literal["generate", "replace", "original"]
JobLayout = Literal["single", "gaming", "split", "fit"]


class CreateJobFromPathOrUrl(BaseModel):
    source_type: Literal["local_path", "url"]
    source_input: str = Field(..., min_length=2)
    title: str | None = None
    rights_confirmed: bool = False
    num_clips: int = Field(default=5, ge=1, le=10)
    clip_length: ClipLengthPreset = "30-60s"
    caption_template: CaptionTemplateId = "hormozi"
    language: str = "en"
    subtitle_mode: SubtitleMode = "generate"
    reframe_mode: JobLayout = "single"
    auto_publish: bool = False
    privacy_status: PrivacyStatus | None = None
    source_thumbnail: str | None = None

    @field_validator("source_input")
    @classmethod
    def _clean_source_input(cls, v: str) -> str:
        return v.strip()


class ClipUpdate(BaseModel):
    title: str | None = None
    description: str | None = None
    hashtags: list[str] | None = None
    tags: list[str] | None = None
    hook_title: str | None = None
    caption_template: CaptionTemplateId | None = None
    approved: bool | None = None


class JobUpdate(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)

    @field_validator("title")
    @classmethod
    def _clean_title(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Title cannot be empty")
        return cleaned


class ClipRerenderRequest(BaseModel):
    caption_template: CaptionTemplateId | None = None
    hook_title: str | None = None
    reframe_mode: Literal["single", "split", "fit", "gaming", "sports", "manual"] = "single"
    subtitle_mode: SubtitleMode = "generate"
    include_hook_banner: bool = False
    manual_center_x: float = Field(default=0.5, ge=0.0, le=1.0)


class ScheduleClipRequest(BaseModel):
    mode: Literal["now", "schedule"] = "schedule"
    scheduled_at: datetime | None = None
    privacy_status: PrivacyStatus = "public"


class RescheduleClipRequest(BaseModel):
    scheduled_at: datetime
    privacy_status: PrivacyStatus | None = None


class AutoScheduleRequest(BaseModel):
    clip_ids: list[str] | None = None
    start_date: str | None = None  # YYYY-MM-DD in creator's timezone
    privacy_status: PrivacyStatus | None = None


class ProbeUrlRequest(BaseModel):
    url: str = Field(..., min_length=4, max_length=2048)


class ProbeUrlResponse(BaseModel):
    url: str
    title: str
    thumbnail_url: str | None = None
    duration_sec: float | None = None
    uploader: str | None = None
    extractor: str | None = None


HighlightColorId = Literal["yellow", "emerald", "violet", "cyan", "pink"]


class BrandKit(BaseModel):
    """Brand styling applied to every render (captions + optional watermark)."""
    brandName: str = Field(default="", max_length=80)
    primaryAccent: HighlightColorId = "yellow"
    defaultTypeface: str = Field(default="", max_length=60)
    defaultTextCase: Literal["uppercase", "title"] = "uppercase"
    autoEmojis: bool = False
    watermarkEnabled: bool = False
    watermarkText: str = Field(default="", max_length=60)
    safeZoneMarginPx: int = Field(default=64, ge=0, le=300)


class AutomationSettingsUpdate(BaseModel):
    daily_post_limit: int | None = Field(default=None, ge=1, le=20)
    autopilot_enabled: bool | None = None
    review_first: bool | None = None
    auto_titles: bool | None = None
    auto_descriptions: bool | None = None
    auto_captions: bool | None = None
    auto_upload: bool | None = None
    auto_schedule: bool | None = None
    default_privacy: PrivacyStatus | None = None
    watch_dir: str | None = None
    default_num_clips: int | None = Field(default=None, ge=1, le=10)
    default_clip_length: ClipLengthPreset | None = None
    default_caption_template: CaptionTemplateId | None = None
    default_language: str | None = None
    default_publish_hour: int | None = Field(default=None, ge=0, le=23)
    daily_time_slots: list[str] | None = None
    preferred_days: list[int] | None = None
    brand_kit: BrandKit | None = None
    timezone: str | None = Field(default=None, max_length=64)

    @field_validator("timezone")
    @classmethod
    def _valid_timezone(cls, v: str | None) -> str | None:
        if v is None:
            return v
        try:
            ZoneInfo(v)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError(f"Unknown time zone '{v}'") from exc
        return v


class AutomationSettingsOut(BaseModel):
    daily_post_limit: int
    autopilot_enabled: bool
    review_first: bool
    auto_titles: bool = True
    auto_descriptions: bool = True
    auto_captions: bool = True
    auto_upload: bool = False
    auto_schedule: bool = True
    default_privacy: str = "public"
    watch_dir: str
    default_num_clips: int
    default_clip_length: str
    default_caption_template: str
    default_language: str
    default_publish_hour: int
    daily_time_slots: list[str] = Field(default_factory=lambda: ["10:00", "16:00", "20:00"])
    preferred_days: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4, 5, 6])
    brand_kit: BrandKit | None = None
    timezone: str = "UTC"

    model_config = {"from_attributes": True}


class AutopilotRunOut(BaseModel):
    id: str
    filename: str
    file_path: str
    job_id: str
    status: str
    created_at: datetime

    model_config = {"from_attributes": True}


class ClipOut(BaseModel):
    id: str
    job_id: str
    rank: int
    start_sec: float
    end_sec: float
    virality_score: int
    hook_title: str
    title: str
    description: str
    hashtags: list[str]
    tags: list[str] | None = None
    seo: dict | None = None
    reason: str
    caption_template: str
    words: list[dict] = Field(default_factory=list)
    editor_state: dict | None = None
    status: str
    approved: bool
    video_path: str | None
    thumbnail_path: str | None
    error_message: str | None
    render_note: str | None = None
    scheduled_at: datetime | None
    youtube_video_id: str | None
    publish_status: str | None
    privacy_status: str = "public"
    uploaded_at: datetime | None = None
    publish_error: str | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


class SaveEditorStateRequest(BaseModel):
    """Editor edits. Trims are seconds from the clip start and never move the clip in the source video."""
    editor_state: dict
    trim_start: float | None = Field(default=None, ge=0.0)
    trim_end: float | None = Field(default=None, gt=0.0)
    hook_title: str | None = None
    title: str | None = None


class SilenceInterval(BaseModel):
    start: float
    end: float
    duration: float


class SilenceDetectResponse(BaseModel):
    silence_intervals: list[SilenceInterval]
    total_silence_sec: float


class TimelineCut(BaseModel):
    """A section removed from the clip, in seconds from the clip start."""
    start: float = Field(..., ge=0.0)
    end: float = Field(..., gt=0.0)


class CaptionStyle(BaseModel):
    """Per-clip caption overrides from the editor: unset = Brand Kit, null = the template's own look."""
    primaryAccent: HighlightColorId | None = None
    defaultTextCase: Literal["uppercase", "title"] | None = None
    defaultTypeface: str | None = Field(default=None, max_length=60)


class EditorPreviewRequest(BaseModel):
    aspect_ratio: Literal["9:16", "1:1", "16:9"] = "9:16"
    reframe_mode: Literal["auto-follow", "split", "fit", "gaming", "manual"] = "auto-follow"
    manual_center_x: float = Field(default=0.5, ge=0.0, le=1.0)
    subtitle_mode: SubtitleMode = "replace"


class EditorPreviewResponse(BaseModel):
    video_url: str
    duration: float
    note: str | None = None


class StudioExportRequest(BaseModel):
    resolution: Literal["1080p", "4K"] = "1080p"
    fps: int = 30
    aspect_ratio: Literal["9:16", "1:1", "16:9"] = "9:16"
    trim_start: float | None = None
    trim_end: float | None = None
    cuts: list[TimelineCut] = Field(default_factory=list, max_length=300)
    caption_style: CaptionStyle | None = None
    reframe_mode: str = "auto-follow"  # auto-follow | split | fit | gaming | manual
    manual_center_x: float = Field(default=0.5, ge=0.0, le=1.0)
    caption_preset: CaptionTemplateId = "hormozi"
    burn_captions: bool = True
    subtitle_mode: SubtitleMode = "generate"
    words: list[dict] | None = None
    words_relative: bool = False  # True when `words` times are relative to the clip start (Studio editor)
    broll_items: list[dict] = Field(default_factory=list)
    sfx_markers: list[dict] = Field(default_factory=list)


class StudioExportResponse(BaseModel):
    status: str
    video_url: str
    thumbnail_url: str | None = None
    width: int
    height: int
    fps: int
    duration: float
    size_bytes: int


class JobOut(BaseModel):
    id: str
    title: str
    source_type: str
    source_input: str
    duration_sec: float | None
    width: int | None
    height: int | None
    num_clips: int
    clip_length: str
    caption_template: str
    language: str
    subtitle_mode: str = "generate"
    reframe_mode: str = "single"
    status: str
    stage: str
    progress_pct: int
    message: str
    failed_stage: str | None
    error_message: str | None
    transcript_cached: bool
    is_autopilot: bool = False
    auto_publish: bool = False
    privacy_status: str | None = None
    source_thumbnail: str | None = None
    created_at: datetime
    updated_at: datetime
    clips: list[ClipOut] = Field(default_factory=list)

    model_config = {"from_attributes": True}


class PasswordRequest(BaseModel):
    password: str = Field(..., min_length=1, max_length=200)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=200)
    new_password: str = Field(..., min_length=1, max_length=200)


class AuthStatus(BaseModel):
    authenticated: bool
    password_set: bool
    can_setup: bool  # no password yet, and this browser is on the PC running ShortsFlow
    password_from_env: bool


class SeoSuggestions(BaseModel):
    titles: list[str]
    description: str
    tags: list[str]
    hashtags: list[str]
    source: Literal["claude", "groq", "basic"]
    note: str | None = None
    generated_at: str


class MomentSearchRequest(BaseModel):
    query: str = Field(..., min_length=2)
    top_k: int = Field(default=3, ge=1, le=10)
    min_duration: float = Field(default=15.0, ge=5.0)
    max_duration: float = Field(default=60.0, le=120.0)


class MomentSearchHit(BaseModel):
    start_sec: float
    end_sec: float
    duration: float
    score: float
    relevance_pct: int
    text: str
    suggested_title: str


class MomentSearchResponse(BaseModel):
    job_id: str
    query: str
    hits: list[MomentSearchHit]


class CustomClipRequest(BaseModel):
    start_sec: float = Field(..., ge=0.0)
    end_sec: float = Field(..., gt=0.0)
    title: str | None = None
    hook_title: str | None = None
    caption_template: CaptionTemplateId = "hormozi"


class NotificationOut(BaseModel):
    id: str
    kind: str
    title: str
    message: str
    job_id: str | None = None
    clip_id: str | None = None
    read: bool
    created_at: datetime

    model_config = {"from_attributes": True}


class DashboardSummaryOut(BaseModel):
    youtube: dict
    stats: dict
    upcoming: list[ClipOut]
    history: list[ClipOut]
    notifications: list[NotificationOut]
