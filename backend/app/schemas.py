from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


class ProjectConfig(BaseModel):
    trim_start_sec: float = Field(default=0.0, ge=0.0)
    trim_end_sec: float | None = Field(default=None, ge=0.0)
    clip_length: Literal["<30s", "30-60s", "60-90s", "auto"] = "30-60s"
    num_clips: int = Field(default=5, ge=1, le=15)
    reframe_mode: Literal["auto", "single_speaker", "two_speaker_split", "game", "sports"] = "auto"
    caption_language: str = "en"
    auto_translate: bool = False
    caption_template: Literal["simple", "hormozi", "karaoke", "beast", "box"] = "hormozi"
    brand_kit_id: str | None = None
    resolution: Literal["1080p", "4k"] = "1080p"


class YouTubeProjectCreate(BaseModel):
    youtube_url: str = Field(..., min_length=8)
    title: str | None = None
    rights_confirmed: bool = False
    config: ProjectConfig = Field(default_factory=ProjectConfig)


class UploadCompleteRequest(BaseModel):
    upload_id: str
    filename: str
    total_chunks: int = Field(..., ge=1)
    title: str | None = None
    config: ProjectConfig = Field(default_factory=ProjectConfig)


class ClipOut(BaseModel):
    id: str
    project_id: str
    rank: int
    virality_score: int
    hook_score: int
    retention_score: int
    hook_title: str
    reason: str
    broll_keywords: list[str]
    start_sec: float
    end_sec: float
    status: str
    reframe_mode: str
    caption_template: str
    broll_enabled: bool
    video_path: str | None
    thumbnail_path: str | None
    is_custom_search: bool
    search_query: str | None
    transcript_excerpt: str | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


class TranscriptChunkOut(BaseModel):
    id: str
    chunk_index: int
    start_sec: float
    end_sec: float
    speaker: str
    text: str
    words: list[dict]

    model_config = {"from_attributes": True}


class ProjectOut(BaseModel):
    id: str
    title: str
    source_type: str
    source_url: str | None
    source_filename: str | None
    duration_sec: float | None
    width: int | None
    height: int | None
    status: str
    current_stage: str
    progress_pct: int
    stage_message: str | None
    error_message: str | None
    failed_stage: str | None
    config: dict
    yt_metadata: dict | None
    yt_heatmap: list | None
    created_at: datetime
    updated_at: datetime
    clips: list[ClipOut] = Field(default_factory=list)

    model_config = {"from_attributes": True}


class SemanticSearchRequest(BaseModel):
    query: str = Field(..., min_length=2, max_length=500)
    top_k: int = Field(default=3, ge=1, le=10)
    create_clip: bool = True


class SemanticSearchHit(BaseModel):
    start_sec: float
    end_sec: float
    score: float
    text: str
    speaker: str
    clip: ClipOut | None = None


class SemanticSearchResponse(BaseModel):
    query: str
    hits: list[SemanticSearchHit]
