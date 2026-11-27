import asyncio
from contextlib import asynccontextmanager
import json
import logging
from pathlib import Path
import threading
from typing import AsyncGenerator

from fastapi import Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
import redis.asyncio as aioredis
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload
from sse_starlette.sse import EventSourceResponse

from app.config import Settings, get_settings
from app.database import SessionLocal, get_db, init_db
from app.models import BrandKit, Clip, Project, TranscriptChunk
from app.schemas import (
    ClipOut,
    ProjectConfig,
    ProjectOut,
    SemanticSearchHit,
    SemanticSearchRequest,
    SemanticSearchResponse,
    TranscriptChunkOut,
    UploadCompleteRequest,
    YouTubeProjectCreate,
)
from app.services.ingest import (
    assemble_upload_chunks,
    extract_preview_clip,
    save_upload_chunk,
    validate_video_filename,
)
from app.services.search import semantic_search_moments
from app.storage import get_storage
from app.workers.tasks import execute_project_pipeline, run_project_pipeline_task

logger = logging.getLogger(__name__)


def _dispatch_pipeline(project_id: str, start_stage: str | None = None) -> None:
    """Dispatch pipeline to Celery, or a background thread when LOCAL_BACKGROUND_DISPATCH=true."""
    cfg = get_settings()
    if cfg.LOCAL_BACKGROUND_DISPATCH:
        def _run_local() -> None:
            storage = get_storage(cfg)
            db = SessionLocal()
            try:
                execute_project_pipeline(
                    db=db,
                    storage=storage,
                    settings=cfg,
                    project_id=project_id,
                    start_stage=start_stage,
                )
            finally:
                db.close()

        threading.Thread(target=_run_local, daemon=True).start()
        return

    if start_stage:
        run_project_pipeline_task.delay(project_id, start_stage=start_stage)
    else:
        run_project_pipeline_task.delay(project_id)


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    settings = get_settings()
    settings.storage_root.mkdir(parents=True, exist_ok=True)
    yield


app = FastAPI(title="ClipForge API", version="1.0.0", lifespan=lifespan)

_settings = get_settings()
app.add_middleware(
    CORSMiddleware,
    allow_origins=_settings.cors_origin_list or ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _clip_to_out(clip: Clip, chunks: list[TranscriptChunk] | None = None) -> ClipOut:
    excerpt = None
    if chunks is not None:
        overlapping = [
            c.text for c in chunks if c.end_sec >= clip.start_sec and c.start_sec <= clip.end_sec
        ]
        excerpt = " ".join(overlapping).strip() or None

    return ClipOut(
        id=clip.id,
        project_id=clip.project_id,
        rank=clip.rank,
        virality_score=clip.virality_score,
        hook_score=clip.hook_score,
        retention_score=clip.retention_score,
        hook_title=clip.hook_title,
        reason=clip.reason,
        broll_keywords=list(clip.broll_keywords or []),
        start_sec=clip.start_sec,
        end_sec=clip.end_sec,
        status=clip.status,
        reframe_mode=clip.reframe_mode,
        caption_template=clip.caption_template,
        broll_enabled=clip.broll_enabled,
        video_path=clip.video_path,
        thumbnail_path=clip.thumbnail_path,
        is_custom_search=clip.is_custom_search,
        search_query=clip.search_query,
        transcript_excerpt=excerpt,
        created_at=clip.created_at,
    )


def _project_to_out(project: Project, include_excerpts: bool = True) -> ProjectOut:
    chunks = project.transcript_chunks if include_excerpts else None
    ordered_clips = sorted(project.clips, key=lambda c: (c.is_custom_search, c.rank))
    return ProjectOut(
        id=project.id,
        title=project.title,
        source_type=project.source_type,
        source_url=project.source_url,
        source_filename=project.source_filename,
        duration_sec=project.duration_sec,
        width=project.width,
        height=project.height,
        status=project.status,
        current_stage=project.current_stage,
        progress_pct=project.progress_pct,
        stage_message=project.stage_message,
        error_message=project.error_message,
        failed_stage=project.failed_stage,
        config=project.config or {},
        yt_metadata=project.yt_metadata,
        yt_heatmap=project.yt_heatmap,
        created_at=project.created_at,
        updated_at=project.updated_at,
        clips=[_clip_to_out(c, chunks) for c in ordered_clips],
    )


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "service": "clipforge-api"}


@app.get("/api/brand-kits")
def list_brand_kits(db: Session = Depends(get_db)) -> list[dict]:
    kits = list(db.scalars(select(BrandKit).order_by(BrandKit.created_at.desc())))
    return [
        {
            "id": k.id,
            "name": k.name,
            "font_family": k.font_family,
            "primary_color": k.primary_color,
            "highlight_color": k.highlight_color,
            "watermark_path": k.watermark_path,
        }
        for k in kits
    ]


@app.post("/api/projects", response_model=ProjectOut)
def create_youtube_project(
    payload: YouTubeProjectCreate,
    db: Session = Depends(get_db),
) -> ProjectOut:
    if not payload.rights_confirmed:
        raise HTTPException(
            status_code=400,
            detail="You must confirm that you own or have rights to repurpose this video.",
        )

    project = Project(
        title=payload.title or "YouTube Import",
        source_type="youtube",
        source_url=payload.youtube_url.strip(),
        rights_confirmed=payload.rights_confirmed,
        status="PENDING",
        current_stage="queued",
        progress_pct=0,
        stage_message="Queued for YouTube ingestion...",
        config=payload.config.model_dump(),
    )
    db.add(project)
    db.commit()
    db.refresh(project)

    _dispatch_pipeline(project.id)
    return _project_to_out(project, include_excerpts=False)


@app.post("/api/projects/upload-chunk")
async def upload_video_chunk(
    upload_id: str = Form(...),
    chunk_index: int = Form(...),
    filename: str = Form(...),
    file: UploadFile = File(...),
    settings: Settings = Depends(get_settings),
) -> dict:
    try:
        validate_video_filename(filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    storage = get_storage(settings)
    data = await file.read()
    save_upload_chunk(storage, upload_id=upload_id, chunk_index=chunk_index, payload=data)
    return {"upload_id": upload_id, "chunk_index": chunk_index, "bytes": len(data)}


@app.post("/api/projects/upload-complete", response_model=ProjectOut)
def complete_chunked_upload(
    payload: UploadCompleteRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ProjectOut:
    try:
        validate_video_filename(payload.filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    project = Project(
        title=payload.title or Path(payload.filename).stem,
        source_type="upload",
        source_filename=payload.filename,
        rights_confirmed=True,
        status="PENDING",
        current_stage="queued",
        progress_pct=0,
        stage_message="Queued for processing...",
        config=payload.config.model_dump(),
    )
    db.add(project)
    db.commit()
    db.refresh(project)

    storage = get_storage(settings)
    try:
        video_key = assemble_upload_chunks(
            storage=storage,
            upload_id=payload.upload_id,
            filename=payload.filename,
            total_chunks=payload.total_chunks,
            project_id=project.id,
        )
    except FileNotFoundError as exc:
        db.delete(project)
        db.commit()
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    project.original_video_path = video_key
    db.commit()
    db.refresh(project)

    _dispatch_pipeline(project.id)
    return _project_to_out(project, include_excerpts=False)


@app.get("/api/projects", response_model=list[ProjectOut])
def list_projects(db: Session = Depends(get_db)) -> list[ProjectOut]:
    projects = list(
        db.scalars(
            select(Project)
            .options(selectinload(Project.clips))
            .order_by(Project.created_at.desc())
        )
    )
    return [_project_to_out(p, include_excerpts=False) for p in projects]


@app.get("/api/projects/{project_id}", response_model=ProjectOut)
def get_project(project_id: str, db: Session = Depends(get_db)) -> ProjectOut:
    project = db.scalar(
        select(Project)
        .options(selectinload(Project.clips), selectinload(Project.transcript_chunks))
        .where(Project.id == project_id)
    )
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return _project_to_out(project, include_excerpts=True)


@app.get("/api/projects/{project_id}/transcript", response_model=list[TranscriptChunkOut])
def get_project_transcript(project_id: str, db: Session = Depends(get_db)) -> list[TranscriptChunkOut]:
    chunks = list(
        db.scalars(
            select(TranscriptChunk)
            .where(TranscriptChunk.project_id == project_id)
            .order_by(TranscriptChunk.chunk_index)
        )
    )
    return [TranscriptChunkOut.model_validate(c) for c in chunks]


@app.post("/api/projects/{project_id}/retry", response_model=ProjectOut)
def retry_project_from_failed_stage(
    project_id: str,
    db: Session = Depends(get_db),
) -> ProjectOut:
    project = db.scalar(
        select(Project).options(selectinload(Project.clips)).where(Project.id == project_id)
    )
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    resume_stage = project.failed_stage or "INGESTING"
    project.status = "PENDING"
    project.error_message = None
    project.stage_message = f"Retrying from {resume_stage}..."
    db.commit()
    db.refresh(project)

    _dispatch_pipeline(project.id, start_stage=resume_stage)
    return _project_to_out(project, include_excerpts=False)


@app.post("/api/projects/{project_id}/search", response_model=SemanticSearchResponse)
def search_project_moments(
    project_id: str,
    payload: SemanticSearchRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> SemanticSearchResponse:
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    hits = semantic_search_moments(
        db=db,
        project_id=project_id,
        query=payload.query,
        top_k=payload.top_k,
    )

    storage = get_storage(settings)
    cfg = project.config or {}
    existing_count = len(list(db.scalars(select(Clip).where(Clip.project_id == project_id))))

    response_hits: list[SemanticSearchHit] = []
    for idx, hit in enumerate(hits):
        created_clip_out = None
        if payload.create_clip and idx == 0 and project.original_video_path:
            clip = Clip(
                project_id=project.id,
                rank=existing_count + 1,
                virality_score=int(round(hit["score"] * 100)),
                hook_score=int(round(hit["score"] * 100)),
                retention_score=80,
                hook_title=f"Search: {payload.query[:70]}",
                reason=f"Semantic match ({hit['score']:.0%}) for query: \"{payload.query}\"",
                broll_keywords=[],
                start_sec=hit["start_sec"],
                end_sec=hit["end_sec"],
                status="PENDING",
                reframe_mode=cfg.get("reframe_mode", "auto"),
                caption_template=cfg.get("caption_template", "hormozi"),
                broll_enabled=False,
                is_custom_search=True,
                search_query=payload.query,
            )
            db.add(clip)
            db.commit()
            db.refresh(clip)

            source_path = storage.resolve_local_path(project.original_video_path)
            if source_path.exists():
                clip_key = f"clips/{project.id}/{clip.id}.mp4"
                thumb_key = f"clips/{project.id}/{clip.id}.jpg"
                rendered, thumb = extract_preview_clip(
                    source_video_path=source_path,
                    start_sec=clip.start_sec,
                    end_sec=clip.end_sec,
                    output_path=storage.resolve_local_path(clip_key),
                    thumbnail_path=storage.resolve_local_path(thumb_key),
                    hwaccel_pref=settings.FFMPEG_HWACCEL,
                )
                clip.video_path = storage.save_local_file(rendered, clip_key)
                clip.thumbnail_path = storage.save_local_file(thumb, thumb_key) if thumb else None
                clip.status = "COMPLETED"
                db.commit()
                db.refresh(clip)

            created_clip_out = _clip_to_out(clip)

        response_hits.append(
            SemanticSearchHit(
                start_sec=hit["start_sec"],
                end_sec=hit["end_sec"],
                score=hit["score"],
                text=hit["text"],
                speaker=hit["speaker"],
                clip=created_clip_out,
            )
        )

    return SemanticSearchResponse(query=payload.query, hits=response_hits)


@app.get("/api/projects/{project_id}/stream")
async def stream_project_progress(
    project_id: str,
    settings: Settings = Depends(get_settings),
) -> EventSourceResponse:
    """Server-Sent Events stream combining Redis pub/sub with DB polling fallback."""

    async def event_generator() -> AsyncGenerator[dict, None]:
        db = SessionLocal()
        try:
            proj = db.get(Project, project_id)
            if not proj:
                yield {"event": "error", "data": json.dumps({"error": "Project not found"})}
                return
            initial = {
                "project_id": proj.id,
                "status": proj.status,
                "current_stage": proj.current_stage,
                "progress_pct": proj.progress_pct,
                "stage_message": proj.stage_message,
                "failed_stage": proj.failed_stage,
                "error_message": proj.error_message,
            }
            yield {"event": "progress", "data": json.dumps(initial)}
            if proj.status in ("COMPLETED", "FAILED"):
                return
        finally:
            db.close()

        redis_client = None
        pubsub = None
        if not settings.LOCAL_BACKGROUND_DISPATCH:
            try:
                redis_client = aioredis.from_url(
                    settings.REDIS_URL,
                    decode_responses=True,
                    socket_connect_timeout=1.0,
                    socket_timeout=1.0,
                )
                pubsub = redis_client.pubsub()
                await asyncio.wait_for(pubsub.subscribe(f"project:{project_id}:progress"), timeout=1.5)
            except Exception:
                redis_client = None
                pubsub = None

        try:
            last_snapshot = ""
            while True:
                if pubsub is not None:
                    msg = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
                    if msg and msg.get("data"):
                        data_str = str(msg["data"])
                        if data_str != last_snapshot:
                            last_snapshot = data_str
                            yield {"event": "progress", "data": data_str}
                        parsed = json.loads(data_str)
                        if parsed.get("status") in ("COMPLETED", "FAILED"):
                            break
                        continue

                # DB polling fallback every 1.2s
                await asyncio.sleep(1.2)
                db = SessionLocal()
                try:
                    proj = db.get(Project, project_id)
                    if not proj:
                        break
                    snap = {
                        "project_id": proj.id,
                        "status": proj.status,
                        "current_stage": proj.current_stage,
                        "progress_pct": proj.progress_pct,
                        "stage_message": proj.stage_message,
                        "failed_stage": proj.failed_stage,
                        "error_message": proj.error_message,
                    }
                    snap_str = json.dumps(snap)
                    if snap_str != last_snapshot:
                        last_snapshot = snap_str
                        yield {"event": "progress", "data": snap_str}
                    if proj.status in ("COMPLETED", "FAILED"):
                        break
                finally:
                    db.close()
        finally:
            if pubsub is not None:
                await pubsub.close()
            if redis_client is not None:
                await redis_client.close()

    return EventSourceResponse(event_generator())


@app.get("/api/media/{media_path:path}")
def serve_media(media_path: str, settings: Settings = Depends(get_settings)):
    storage = get_storage(settings)
    try:
        local_path = storage.resolve_local_path(media_path)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not local_path.exists():
        raise HTTPException(status_code=404, detail="Media file not found")
    return FileResponse(path=local_path)
