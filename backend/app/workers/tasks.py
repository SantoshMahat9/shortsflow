from collections.abc import Callable
import json
import logging
from pathlib import Path

import redis
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import SessionLocal
from app.models import Clip, Project, TranscriptChunk
from app.services.ingest import (
    download_youtube_section,
    download_youtube_video,
    extract_audio_wav,
    extract_preview_clip,
    fetch_youtube_metadata,
    probe_video,
)
from app.services.search import index_project_transcript_chunks
from app.services.transcribe import (
    assign_speakers_to_words,
    build_transcript_chunks,
    diarize_audio,
    transcribe_audio_words,
)
from app.services.viral_finder import (
    detect_audio_excitement_peaks,
    detect_viral_moments,
    find_heatmap_peaks,
)
from app.storage import StorageAdapter, get_storage
from app.workers.celery_app import celery_app

logger = logging.getLogger(__name__)

PIPELINE_STAGES = [
    "INGESTING",
    "TRANSCRIBING",
    "FINDING_VIRAL",
    "REFRAMING",
    "CAPTIONING",
    "RENDERING",
]


def publish_progress_event(redis_url: str, project_id: str, payload: dict) -> None:
    """Publish progress update to Redis pub/sub for live SSE streaming."""
    try:
        client = redis.Redis.from_url(
            redis_url,
            decode_responses=True,
            socket_connect_timeout=1.0,
            socket_timeout=1.0,
        )
        client.publish(f"project:{project_id}:progress", json.dumps(payload))
        client.close()
    except Exception as exc:
        logger.debug("Redis progress publish skipped (%s)", exc)


def _update_project_stage(
    db: Session,
    project: Project,
    status: str,
    stage: str,
    progress_pct: int,
    message: str,
    publisher: Callable[[str, dict], None] | None = None,
) -> None:
    project.status = status
    project.current_stage = stage
    project.progress_pct = progress_pct
    project.stage_message = message
    project.error_message = None
    db.commit()
    if publisher:
        publisher(
            project.id,
            {
                "project_id": project.id,
                "status": status,
                "current_stage": stage,
                "progress_pct": progress_pct,
                "stage_message": message,
                "failed_stage": project.failed_stage,
                "error_message": None,
            },
        )


def stage_ingest(db: Session, storage: StorageAdapter, project: Project) -> None:
    cfg = project.config or {}
    trim_start = float(cfg.get("trim_start_sec") or 0.0)
    trim_end = cfg.get("trim_end_sec")
    trim_end_val = float(trim_end) if trim_end is not None else None
    max_height = 2160 if cfg.get("resolution") == "4k" else 1080

    if project.source_type == "youtube":
        if not project.source_url:
            raise ValueError("Missing YouTube URL on project.")
        meta = fetch_youtube_metadata(project.source_url)
        project.yt_metadata = meta
        project.yt_heatmap = meta.get("heatmap", [])
        if project.title in ("Untitled Project", "YouTube Import", ""):
            project.title = meta.get("title") or project.title

        source_key = f"projects/{project.id}/source.mp4"
        source_path = storage.resolve_local_path(source_key)
        if not source_path.exists():
            if trim_end_val is not None and trim_end_val > trim_start:
                download_youtube_section(
                    project.source_url,
                    start_sec=trim_start,
                    end_sec=trim_end_val,
                    output_path=source_path,
                    max_height=max_height,
                )
                # Section already trimmed to [trim_start, trim_end]
                trim_start = 0.0
                trim_end_val = None
            else:
                download_youtube_video(project.source_url, output_path=source_path, max_height=max_height)
        project.original_video_path = storage.save_local_file(source_path, source_key)
    else:
        if not project.original_video_path:
            raise ValueError("Missing uploaded video file path.")
        source_path = storage.resolve_local_path(project.original_video_path)
        if not source_path.exists():
            raise FileNotFoundError(f"Uploaded video not found at {source_path}")

    probe = probe_video(source_path)
    project.duration_sec = probe.duration_sec
    project.width = probe.width
    project.height = probe.height
    project.fps = probe.fps

    audio_key = f"projects/{project.id}/audio_16k.wav"
    audio_path = storage.resolve_local_path(audio_key)
    extract_audio_wav(source_path, audio_path, start_sec=trim_start, end_sec=trim_end_val)
    project.audio_path = storage.save_local_file(audio_path, audio_key)
    db.commit()


def stage_transcribe(
    db: Session,
    storage: StorageAdapter,
    settings: Settings,
    project: Project,
) -> None:
    if not project.audio_path:
        raise ValueError("Missing extracted audio WAV for transcription.")
    audio_path = storage.resolve_local_path(project.audio_path)
    cfg = project.config or {}
    time_offset = float(cfg.get("trim_start_sec") or 0.0) if project.source_type == "upload" else 0.0

    words, detected_lang = transcribe_audio_words(
        audio_wav_path=audio_path,
        model_name=settings.WHISPER_MODEL,
        device_pref=settings.WHISPER_DEVICE,
        language=cfg.get("caption_language"),
        auto_translate=bool(cfg.get("auto_translate", False)),
        time_offset_sec=time_offset,
    )
    speaker_segments = diarize_audio(
        audio_wav_path=audio_path,
        hf_token=settings.HF_TOKEN,
        time_offset_sec=time_offset,
    )
    diarized_words = assign_speakers_to_words(words, speaker_segments)
    chunks = build_transcript_chunks(diarized_words)

    db.execute(delete(TranscriptChunk).where(TranscriptChunk.project_id == project.id))
    for ch in chunks:
        db.add(
            TranscriptChunk(
                project_id=project.id,
                chunk_index=ch["chunk_index"],
                start_sec=ch["start_sec"],
                end_sec=ch["end_sec"],
                speaker=ch["speaker"],
                text=ch["text"],
                words=ch["words"],
            )
        )
    meta = dict(project.yt_metadata or {})
    meta["detected_language"] = detected_lang
    project.yt_metadata = meta
    db.commit()

    index_project_transcript_chunks(db, project.id)


def stage_find_viral(
    db: Session,
    storage: StorageAdapter,
    settings: Settings,
    project: Project,
) -> None:
    if not project.audio_path:
        raise ValueError("Missing extracted audio WAV for viral scoring.")
    audio_path = storage.resolve_local_path(project.audio_path)
    cfg = project.config or {}
    time_offset = float(cfg.get("trim_start_sec") or 0.0) if project.source_type == "upload" else 0.0

    chunk_rows = list(
        db.scalars(
            select(TranscriptChunk)
            .where(TranscriptChunk.project_id == project.id)
            .order_by(TranscriptChunk.chunk_index)
        )
    )
    chunks = [
        {
            "chunk_index": c.chunk_index,
            "start_sec": c.start_sec,
            "end_sec": c.end_sec,
            "speaker": c.speaker,
            "text": c.text,
            "words": c.words,
        }
        for c in chunk_rows
    ]
    all_words = [w for c in chunks for w in (c.get("words") or [])]

    audio_peaks = detect_audio_excitement_peaks(audio_path, time_offset_sec=time_offset)
    heatmap_peaks = find_heatmap_peaks(project.yt_heatmap)

    viral_clips = detect_viral_moments(
        chunks=chunks,
        words=all_words,
        audio_peaks=audio_peaks,
        heatmap_peaks=heatmap_peaks,
        clip_length_pref=cfg.get("clip_length", "30-60s"),
        num_clips=int(cfg.get("num_clips", 5)),
        anthropic_api_key=settings.ANTHROPIC_API_KEY,
        model_name=settings.CLAUDE_VIRAL_MODEL,
    )

    db.execute(delete(Clip).where(Clip.project_id == project.id, Clip.is_custom_search.is_(False)))
    for item in viral_clips:
        db.add(
            Clip(
                project_id=project.id,
                rank=int(item.get("rank", 1)),
                virality_score=int(item.get("virality_score", 75)),
                hook_score=int(item.get("hook_score", 75)),
                retention_score=int(item.get("retention_score", 75)),
                hook_title=item.get("hook_title", "Viral Highlight"),
                reason=item.get("reason", ""),
                broll_keywords=item.get("broll_keywords", []),
                start_sec=float(item["start_sec"]),
                end_sec=float(item["end_sec"]),
                status="PENDING",
                reframe_mode=cfg.get("reframe_mode", "auto"),
                caption_template=cfg.get("caption_template", "hormozi"),
                broll_enabled=bool(settings.PEXELS_API_KEY),
            )
        )
    db.commit()


def stage_reframe(db: Session, project: Project) -> None:
    """Prepare 9:16 reframing plan (upgraded with 4-mode vision tracking in Milestone 2)."""
    clips = list(db.scalars(select(Clip).where(Clip.project_id == project.id)))
    for clip in clips:
        clip.status = "REFRAMED"
    db.commit()


def stage_captions_and_broll(db: Session, project: Project) -> None:
    """Prepare captions & B-roll assets (upgraded with .ass + Pexels in Milestone 2)."""
    clips = list(db.scalars(select(Clip).where(Clip.project_id == project.id)))
    for clip in clips:
        clip.status = "CAPTIONED"
    db.commit()


def stage_render(
    db: Session,
    storage: StorageAdapter,
    settings: Settings,
    project: Project,
) -> None:
    """Render vertical 9:16 clips & thumbnails via FFmpeg."""
    if not project.original_video_path:
        raise ValueError("Missing source video for rendering.")
    source_path = storage.resolve_local_path(project.original_video_path)
    clips = list(
        db.scalars(select(Clip).where(Clip.project_id == project.id).order_by(Clip.rank))
    )

    for clip in clips:
        clip_key = f"clips/{project.id}/{clip.id}.mp4"
        thumb_key = f"clips/{project.id}/{clip.id}.jpg"
        out_path = storage.resolve_local_path(clip_key)
        thumb_path = storage.resolve_local_path(thumb_key)

        rendered, generated_thumb = extract_preview_clip(
            source_video_path=source_path,
            start_sec=clip.start_sec,
            end_sec=clip.end_sec,
            output_path=out_path,
            thumbnail_path=thumb_path,
            hwaccel_pref=settings.FFMPEG_HWACCEL,
        )
        clip.video_path = storage.save_local_file(rendered, clip_key)
        clip.thumbnail_path = (
            storage.save_local_file(generated_thumb, thumb_key) if generated_thumb else None
        )
        clip.status = "COMPLETED"
        if clip.rank == 1 and not project.thumbnail_path and clip.thumbnail_path:
            project.thumbnail_path = clip.thumbnail_path
    db.commit()


def execute_project_pipeline(
    db: Session,
    storage: StorageAdapter,
    settings: Settings,
    project_id: str,
    start_stage: str | None = None,
    publisher: Callable[[str, dict], None] | None = None,
    stage_overrides: dict[str, Callable[..., None]] | None = None,
) -> Project:
    """
    Execute the ClipForge pipeline with stage-level error handling and resumable retries.
    Every stage is an isolated pure/testable function.
    """
    project = db.get(Project, project_id)
    if project is None:
        raise ValueError(f"Project {project_id} not found.")

    start_idx = 0
    if start_stage and start_stage in PIPELINE_STAGES:
        start_idx = PIPELINE_STAGES.index(start_stage)

    overrides = stage_overrides or {}

    stage_runners: dict[str, tuple[str, int, str, Callable[[], None]]] = {
        "INGESTING": (
            "ingesting",
            15,
            "Ingesting video & extracting 16kHz audio...",
            lambda: overrides["INGESTING"](db, storage, project)
            if "INGESTING" in overrides
            else stage_ingest(db, storage, project),
        ),
        "TRANSCRIBING": (
            "transcribing",
            35,
            "Transcribing word timestamps, diarizing speakers & indexing pgvector...",
            lambda: overrides["TRANSCRIBING"](db, storage, settings, project)
            if "TRANSCRIBING" in overrides
            else stage_transcribe(db, storage, settings, project),
        ),
        "FINDING_VIRAL": (
            "finding_viral",
            60,
            "Scoring viral moments (Claude + librosa spikes + YouTube heatmap)...",
            lambda: overrides["FINDING_VIRAL"](db, storage, settings, project)
            if "FINDING_VIRAL" in overrides
            else stage_find_viral(db, storage, settings, project),
        ),
        "REFRAMING": (
            "reframing",
            75,
            "Reframing clips to 9:16 vertical layout...",
            lambda: overrides["REFRAMING"](db, project)
            if "REFRAMING" in overrides
            else stage_reframe(db, project),
        ),
        "CAPTIONING": (
            "captioning",
            88,
            "Generating word-highlighted captions & B-roll plan...",
            lambda: overrides["CAPTIONING"](db, project)
            if "CAPTIONING" in overrides
            else stage_captions_and_broll(db, project),
        ),
        "RENDERING": (
            "rendering",
            95,
            "Rendering 9:16 MP4 clips & thumbnails with FFmpeg...",
            lambda: overrides["RENDERING"](db, storage, settings, project)
            if "RENDERING" in overrides
            else stage_render(db, storage, settings, project),
        ),
    }

    for stage_name in PIPELINE_STAGES[start_idx:]:
        stage_slug, pct, msg, runner = stage_runners[stage_name]
        try:
            _update_project_stage(db, project, stage_name, stage_slug, pct, msg, publisher)
            runner()
        except Exception as exc:
            logger.exception("Pipeline failed at stage=%s for project=%s", stage_name, project_id)
            project.status = "FAILED"
            project.failed_stage = stage_name
            project.error_message = str(exc)
            project.stage_message = f"Failed during {stage_slug}: {exc}"
            db.commit()
            if publisher:
                publisher(
                    project.id,
                    {
                        "project_id": project.id,
                        "status": "FAILED",
                        "current_stage": stage_slug,
                        "progress_pct": pct,
                        "failed_stage": stage_name,
                        "error_message": str(exc),
                        "stage_message": project.stage_message,
                    },
                )
            return project

    project.status = "COMPLETED"
    project.current_stage = "completed"
    project.progress_pct = 100
    project.failed_stage = None
    project.error_message = None
    project.stage_message = "All viral clips rendered and ready!"
    db.commit()
    if publisher:
        publisher(
            project.id,
            {
                "project_id": project.id,
                "status": "COMPLETED",
                "current_stage": "completed",
                "progress_pct": 100,
                "failed_stage": None,
                "error_message": None,
                "stage_message": project.stage_message,
            },
        )
    return project


@celery_app.task(name="clipforge.run_pipeline")
def run_project_pipeline_task(project_id: str, start_stage: str | None = None) -> dict:
    """Celery task entrypoint executing the ClipForge pipeline for a project."""
    settings = get_settings()
    storage = get_storage(settings)
    db = SessionLocal()
    try:
        def _pub(pid: str, payload: dict) -> None:
            publish_progress_event(settings.REDIS_URL, pid, payload)

        project = execute_project_pipeline(
            db=db,
            storage=storage,
            settings=settings,
            project_id=project_id,
            start_stage=start_stage,
            publisher=_pub,
        )
        return {"project_id": project.id, "status": project.status}
    finally:
        db.close()
