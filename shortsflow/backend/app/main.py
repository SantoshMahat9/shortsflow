import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
import json
import logging
from pathlib import Path
import shutil
import threading
import time
from typing import AsyncGenerator

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse
import redis.asyncio as aioredis
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload
from sse_starlette.sse import EventSourceResponse

from app.config import Settings, get_settings
from app.database import SessionLocal, get_db, init_db
from app.models import AutopilotRun, Clip, Job, TranscriptCache, YouTubeToken
from app.pipeline.captions import CAPTION_PRESETS
from app.pipeline.orchestrator import rerender_clip_with_template, run_job_pipeline
from app.schemas import (
    AutomationSettingsOut,
    AutomationSettingsUpdate,
    AutopilotRunOut,
    ClipOut,
    ClipRerenderRequest,
    ClipUpdate,
    CreateJobFromPathOrUrl,
    CustomClipRequest,
    JobOut,
    MomentSearchHit,
    MomentSearchRequest,
    MomentSearchResponse,
    ScheduleClipRequest,
)
from app.services.autopilot import scan_watch_folder
from app.services.search import search_transcript_moments
from app.services.youtube import (
    build_oauth_flow,
    count_posts_on_date,
    get_or_create_settings,
    get_youtube_connection_status,
    upload_short_to_youtube,
)
from app.workers.tasks import run_job_task

logger = logging.getLogger(__name__)
ALLOWED_EXTS = {".mp4", ".mov", ".webm"}
_oauth_states: dict[str, str] = {}


def _dispatch_job(job_id: str, start_stage: str | None = None) -> None:
    cfg = get_settings()
    if cfg.LOCAL_BACKGROUND_DISPATCH:
        def _worker() -> None:
            db = SessionLocal()
            try:
                run_job_pipeline(db=db, settings=cfg, job_id=job_id, start_stage=start_stage)
            finally:
                db.close()

        threading.Thread(target=_worker, daemon=True).start()
        return

    run_job_task.delay(job_id, start_stage=start_stage)


def _autopilot_loop(stop_event: threading.Event) -> None:
    """Lightweight watched-folder poller when running in local dev mode."""
    while not stop_event.wait(15.0):
        cfg = get_settings()
        if not cfg.LOCAL_BACKGROUND_DISPATCH:
            continue
        db = SessionLocal()
        try:
            auto = get_or_create_settings(db, cfg)
            if auto.autopilot_enabled:
                scan_watch_folder(db, cfg, lambda jid: _dispatch_job(jid))
        except Exception as exc:
            logger.debug("Autopilot loop tick error: %s", exc)
        finally:
            db.close()


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    cfg = get_settings()
    cfg.storage_root.mkdir(parents=True, exist_ok=True)
    Path(cfg.WATCH_DIR).mkdir(parents=True, exist_ok=True)
    stop_event = threading.Event()
    if cfg.LOCAL_BACKGROUND_DISPATCH:
        threading.Thread(target=_autopilot_loop, args=(stop_event,), daemon=True).start()
    yield
    stop_event.set()


app = FastAPI(title="ShortsFlow API", version="1.0.0", lifespan=lifespan)

_cfg = get_settings()
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cfg.cors_origin_list or ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict:
    cfg = get_settings()
    return {
        "status": "ok",
        "service": "shortsflow",
        "transcribe_backend": cfg.TRANSCRIBE_BACKEND,
        "groq_configured": bool(cfg.GROQ_API_KEY),
        "anthropic_configured": bool(cfg.ANTHROPIC_API_KEY),
    }


@app.get("/api/templates")
def list_caption_templates() -> list[dict]:
    return [
        {
            "id": key,
            "name": preset.name,
            "uppercase": preset.uppercase,
            "font_size": preset.font_size,
            "border_style": preset.border_style,
        }
        for key, preset in CAPTION_PRESETS.items()
    ]


@app.post("/api/jobs/upload", response_model=JobOut)
def create_job_from_upload(
    file: UploadFile = File(...),
    num_clips: int = Form(5),
    clip_length: str = Form("30-60s"),
    caption_template: str = Form("hormozi"),
    language: str = Form("en"),
    rights_confirmed: bool = Form(True),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> JobOut:
    if not rights_confirmed:
        raise HTTPException(status_code=400, detail="Confirm you own or have rights to this video.")
    filename = file.filename or "upload.mp4"
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTS:
        raise HTTPException(status_code=400, detail=f"Unsupported file format '{ext}'. Use MP4, MOV, or WEBM.")

    job = Job(
        title=Path(filename).stem,
        source_type="upload",
        source_input=filename,
        num_clips=max(1, min(10, num_clips)),
        clip_length=clip_length,
        caption_template=caption_template,
        language=language,
        status="PENDING",
        stage="queued",
        progress_pct=0,
        message="Upload saved, starting fast pipeline...",
    )
    db.add(job)
    db.commit()
    db.refresh(job)

    rel_video = f"jobs/{job.id}/source{ext}"
    abs_video = settings.storage_root / rel_video
    abs_video.parent.mkdir(parents=True, exist_ok=True)
    with abs_video.open("wb") as out:
        shutil.copyfileobj(file.file, out, length=4 * 1024 * 1024)

    job.video_path = rel_video
    db.commit()
    db.refresh(job)

    _dispatch_job(job.id)
    return JobOut.model_validate(job)


@app.post("/api/jobs", response_model=JobOut)
def create_job_from_path_or_url(
    payload: CreateJobFromPathOrUrl,
    db: Session = Depends(get_db),
) -> JobOut:
    if payload.source_type == "url" and not payload.rights_confirmed:
        raise HTTPException(
            status_code=400,
            detail="Only process content you own or have rights to. Check the rights confirmation box.",
        )

    if payload.source_type == "local_path":
        p = Path(payload.source_input.strip())
        if not p.exists():
            raise HTTPException(status_code=400, detail=f"Local video file does not exist: {p}")
        if p.suffix.lower() not in ALLOWED_EXTS:
            raise HTTPException(status_code=400, detail="Local file must be MP4, MOV, or WEBM.")
        title = payload.title or p.stem
    else:
        title = payload.title or "Owned URL Import"

    job = Job(
        title=title,
        source_type=payload.source_type,
        source_input=payload.source_input.strip(),
        num_clips=payload.num_clips,
        clip_length=payload.clip_length,
        caption_template=payload.caption_template,
        language=payload.language,
        status="PENDING",
        stage="queued",
        progress_pct=0,
        message="Queued...",
    )
    db.add(job)
    db.commit()
    db.refresh(job)

    _dispatch_job(job.id)
    return JobOut.model_validate(job)


@app.get("/api/jobs", response_model=list[JobOut])
def list_jobs(db: Session = Depends(get_db)) -> list[JobOut]:
    jobs = list(db.scalars(select(Job).options(selectinload(Job.clips)).order_by(Job.created_at.desc())))
    return [JobOut.model_validate(j) for j in jobs]


@app.get("/api/jobs/{job_id}", response_model=JobOut)
def get_job(job_id: str, db: Session = Depends(get_db)) -> JobOut:
    job = db.scalar(select(Job).options(selectinload(Job.clips)).where(Job.id == job_id))
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return JobOut.model_validate(job)


@app.post("/api/jobs/{job_id}/retry", response_model=JobOut)
def retry_failed_job(job_id: str, db: Session = Depends(get_db)) -> JobOut:
    job = db.scalar(select(Job).options(selectinload(Job.clips)).where(Job.id == job_id))
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    stage = job.failed_stage or "INGEST"
    job.status = "PENDING"
    job.error_message = None
    job.message = f"Retrying from {stage}..."
    db.commit()
    db.refresh(job)
    _dispatch_job(job.id, start_stage=stage)
    return JobOut.model_validate(job)


@app.patch("/api/clips/{clip_id}", response_model=ClipOut)
def update_clip(clip_id: str, payload: ClipUpdate, db: Session = Depends(get_db)) -> ClipOut:
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    for field in ("title", "description", "hashtags", "hook_title", "caption_template", "approved"):
        val = getattr(payload, field)
        if val is not None:
            setattr(clip, field, val)
    if payload.approved is True and clip.status == "READY":
        clip.status = "APPROVED"
    elif payload.approved is False and clip.status == "APPROVED":
        clip.status = "READY"
    db.commit()
    db.refresh(clip)
    return ClipOut.model_validate(clip)


@app.post("/api/clips/{clip_id}/rerender", response_model=ClipOut)
def rerender_clip(
    clip_id: str,
    payload: ClipRerenderRequest | None = None,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ClipOut:
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    job = db.get(Job, clip.job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Parent job not found")

    p = payload or ClipRerenderRequest()
    if p.caption_template:
        clip.caption_template = p.caption_template
    if p.hook_title is not None:
        clip.hook_title = p.hook_title

    updated = rerender_clip_with_template(
        db=db,
        settings=settings,
        clip=clip,
        job=job,
        reframe_mode=p.reframe_mode,
        subtitle_mode=p.subtitle_mode,
        include_hook_banner=p.include_hook_banner,
        manual_center_x=p.manual_center_x,
    )
    return ClipOut.model_validate(updated)


@app.delete("/api/clips/{clip_id}")
def delete_clip(
    clip_id: str,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict:
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    for rel in (clip.video_path, clip.thumbnail_path):
        if rel:
            p = settings.storage_root / rel
            if p.exists():
                p.unlink(missing_ok=True)
    db.delete(clip)
    db.commit()
    return {"deleted": clip_id}


# === Step 3: YouTube OAuth & Scheduling ===


@app.get("/api/settings", response_model=AutomationSettingsOut)
def get_automation_settings(
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AutomationSettingsOut:
    return AutomationSettingsOut.model_validate(get_or_create_settings(db, settings))


@app.patch("/api/settings", response_model=AutomationSettingsOut)
def update_automation_settings(
    payload: AutomationSettingsUpdate,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AutomationSettingsOut:
    row = get_or_create_settings(db, settings)
    for field, val in payload.model_dump(exclude_unset=True).items():
        setattr(row, field, val)
    db.commit()
    db.refresh(row)
    return AutomationSettingsOut.model_validate(row)


@app.post("/api/jobs/{job_id}/search-moments", response_model=MomentSearchResponse)
def search_job_moments(
    job_id: str,
    payload: MomentSearchRequest,
    db: Session = Depends(get_db),
) -> MomentSearchResponse:
    job = db.get(Job, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")

    words: list[dict] = []
    segments: list[dict] = []
    if job.file_sha256:
        cached = db.scalar(
            select(TranscriptCache).where(
                TranscriptCache.file_sha256 == job.file_sha256,
                TranscriptCache.language == job.language,
            )
        )
        if cached:
            words = list(cached.words or [])
            segments = list(cached.segments or [])

    hits = search_transcript_moments(
        words=words,
        segments=segments,
        query=payload.query,
        top_k=payload.top_k,
        min_duration=payload.min_duration,
        max_duration=payload.max_duration,
    )
    return MomentSearchResponse(
        job_id=job.id,
        query=payload.query,
        hits=[MomentSearchHit(**h) for h in hits],
    )


@app.post("/api/jobs/{job_id}/clip-moment", response_model=ClipOut)
def clip_custom_moment(
    job_id: str,
    payload: CustomClipRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ClipOut:
    import uuid
    job = db.get(Job, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if not job.video_path or not Path(job.video_path).exists():
        raise HTTPException(status_code=400, detail="Source video not available on disk")

    words: list[dict] = []
    if job.file_sha256:
        cached = db.scalar(
            select(TranscriptCache).where(
                TranscriptCache.file_sha256 == job.file_sha256,
                TranscriptCache.language == job.language,
            )
        )
        if cached:
            words = list(cached.words or [])

    rank = len(job.clips) + 1
    hook = payload.hook_title or f"Custom Highlight #{rank}"
    title = payload.title or f"{job.title} - Clip #{rank}"
    clip_id = str(uuid.uuid4())

    new_clip = Clip(
        id=clip_id,
        job_id=job.id,
        rank=rank,
        start_sec=payload.start_sec,
        end_sec=payload.end_sec,
        virality_score=88,
        hook_title=hook,
        title=title,
        description=f"{hook}\n\nFrom: {job.title}",
        hashtags=["#Shorts", "#Viral", "#Clip"],
        reason="Semantic prompt moment extraction",
        caption_template=payload.caption_template,
        status="PENDING",
    )
    db.add(new_clip)
    db.commit()
    db.refresh(new_clip)

    try:
        from app.pipeline.render import render_short_clip
        from app.pipeline.captions import build_ass_subtitles, HookBanner
        from app.pipeline.crop import compute_9_16_crop_box

        video_path = Path(job.video_path)
        out_clip_path = settings.storage_rendered_dir / f"clip_{new_clip.id}.mp4"
        out_thumb_path = settings.storage_rendered_dir / f"thumb_{new_clip.id}.jpg"
        out_ass_path = settings.storage_cache_dir / f"captions_{new_clip.id}.ass"

        sub_words = [
            w for w in words
            if float(w.get("end", 0)) >= new_clip.start_sec and float(w.get("start", 0)) <= new_clip.end_sec
        ]
        hook_banner = HookBanner(title=new_clip.hook_title, duration_sec=3.0)
        build_ass_subtitles(
            words=sub_words,
            out_ass_path=out_ass_path,
            template=new_clip.caption_template,
            time_offset_sec=new_clip.start_sec,
            hook_banner=hook_banner,
        )

        crop_filter = compute_9_16_crop_box(video_path, start_sec=new_clip.start_sec, duration_sec=new_clip.end_sec - new_clip.start_sec)

        render_short_clip(
            src_video=video_path,
            start_sec=new_clip.start_sec,
            end_sec=new_clip.end_sec,
            crop_filter=crop_filter,
            ass_path=out_ass_path,
            out_clip_path=out_clip_path,
            out_thumb_path=out_thumb_path,
        )

        new_clip.video_path = f"/storage/rendered/{out_clip_path.name}"
        new_clip.thumbnail_path = f"/storage/rendered/{out_thumb_path.name}"
        new_clip.status = "READY"
        db.commit()
        db.refresh(new_clip)
    except Exception as exc:
        logger.exception("Failed to render custom moment clip: %s", exc)
        new_clip.status = "FAILED"
        new_clip.error_message = str(exc)
        db.commit()
        db.refresh(new_clip)

    return ClipOut.model_validate(new_clip)


@app.get("/api/schedule", response_model=list[ClipOut])
def list_scheduled_clips(db: Session = Depends(get_db)) -> list[ClipOut]:
    clips = list(
        db.scalars(
            select(Clip)
            .where(Clip.scheduled_at.is_not(None))
            .order_by(Clip.scheduled_at.asc())
        )
    )
    return [ClipOut.model_validate(c) for c in clips]


@app.post("/api/clips/{clip_id}/schedule", response_model=ClipOut)
def schedule_or_publish_clip(
    clip_id: str,
    payload: ScheduleClipRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ClipOut:
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")

    cfg = get_or_create_settings(db, settings)
    target_dt = (
        datetime.now(timezone.utc)
        if payload.mode == "now"
        else (payload.scheduled_at or datetime.now(timezone.utc))
    )
    if target_dt.tzinfo is None:
        target_dt = target_dt.replace(tzinfo=timezone.utc)

    existing_count = count_posts_on_date(db, target_dt.astimezone(timezone.utc).date(), exclude_clip_id=clip.id)
    if existing_count >= cfg.daily_post_limit:
        raise HTTPException(
            status_code=400,
            detail=f"Daily posting limit ({cfg.daily_post_limit}/day) reached for {target_dt.date().isoformat()}.",
        )

    yt_status = get_youtube_connection_status(db, settings)
    if payload.mode == "now":
        try:
            upload_short_to_youtube(db, settings, clip, publish_at=None)
        except Exception as exc:
            clip.publish_status = "FAILED"
            clip.publish_error = str(exc)
            db.commit()
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    else:
        clip.approved = True
        clip.status = "APPROVED"
        clip.scheduled_at = target_dt
        clip.publish_status = "SCHEDULED"
        clip.publish_error = None
        if yt_status["connected"]:
            try:
                upload_short_to_youtube(db, settings, clip, publish_at=target_dt)
            except Exception as exc:
                clip.publish_error = str(exc)
        db.commit()

    db.refresh(clip)
    return ClipOut.model_validate(clip)


@app.get("/api/youtube/status")
def youtube_status(db: Session = Depends(get_db), settings: Settings = Depends(get_settings)) -> dict:
    return get_youtube_connection_status(db, settings)


@app.get("/api/youtube/auth-url")
def youtube_auth_url(settings: Settings = Depends(get_settings)) -> dict:
    try:
        flow = build_oauth_flow(settings)
        auth_url, state = flow.authorization_url(
            access_type="offline",
            include_granted_scopes="true",
            prompt="consent",
        )
        _oauth_states[state] = state
        return {"auth_url": auth_url, "state": state}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/youtube/oauth/callback")
def youtube_oauth_callback(
    code: str = Query(...),
    state: str = Query(""),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    try:
        flow = build_oauth_flow(settings)
        flow.fetch_token(code=code)
        creds = flow.credentials

        from googleapiclient.discovery import build

        yt = build("youtube", "v3", credentials=creds)
        ch_resp = yt.channels().list(part="snippet", mine=True).execute()
        items = ch_resp.get("items") or []
        channel_title = items[0]["snippet"]["title"] if items else "Connected YouTube Channel"

        existing = db.get(YouTubeToken, 1)
        if existing:
            existing.channel_title = channel_title
            existing.credentials_json = creds.to_json()
        else:
            db.add(YouTubeToken(id=1, channel_title=channel_title, credentials_json=creds.to_json()))
        db.commit()
        return HTMLResponse(
            "<html><body style='background:#0e0e10;color:#fff;font-family:sans-serif;padding:40px'>"
            f"<h2>YouTube Connected: {channel_title}</h2>"
            "<p>You can close this tab and return to ShortsFlow.</p>"
            "<script>window.opener && window.opener.postMessage('yt-connected','*');</script>"
            "</body></html>"
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"OAuth callback failed: {exc}") from exc


@app.post("/api/youtube/disconnect")
def youtube_disconnect(db: Session = Depends(get_db)) -> dict:
    token = db.get(YouTubeToken, 1)
    if token:
        db.delete(token)
        db.commit()
    return {"connected": False}


# === Step 4: Autopilot ===


@app.get("/api/autopilot/runs", response_model=list[AutopilotRunOut])
def list_autopilot_runs(db: Session = Depends(get_db)) -> list[AutopilotRunOut]:
    runs = list(db.scalars(select(AutopilotRun).order_by(AutopilotRun.created_at.desc())))
    return [AutopilotRunOut.model_validate(r) for r in runs]


@app.post("/api/autopilot/scan", response_model=list[JobOut])
def trigger_autopilot_scan(
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> list[JobOut]:
    jobs = scan_watch_folder(db, settings, lambda jid: _dispatch_job(jid))
    return [JobOut.model_validate(j) for j in jobs]


@app.get("/api/jobs/{job_id}/stream")
async def stream_job_progress(
    job_id: str,
    settings: Settings = Depends(get_settings),
) -> EventSourceResponse:
    """SSE stream emitting live stage progress and each finished clip immediately."""

    async def event_gen() -> AsyncGenerator[dict, None]:
        known_ready_clips: set[str] = set()
        last_snap = ""

        redis_client = None
        pubsub = None
        if not settings.LOCAL_BACKGROUND_DISPATCH:
            try:
                redis_client = aioredis.from_url(settings.REDIS_URL, decode_responses=True, socket_connect_timeout=1.0)
                pubsub = redis_client.pubsub()
                await asyncio.wait_for(pubsub.subscribe(f"shortsflow:job:{job_id}"), timeout=1.5)
            except Exception:
                redis_client = None
                pubsub = None

        try:
            while True:
                if pubsub is not None:
                    msg = await pubsub.get_message(ignore_subscribe_messages=True, timeout=0.8)
                    if msg and msg.get("data"):
                        raw = str(msg["data"])
                        parsed = json.loads(raw)
                        yield {"event": parsed.get("type", "progress"), "data": raw}
                        if parsed.get("status") in ("COMPLETED", "FAILED"):
                            break
                        continue

                db = SessionLocal()
                try:
                    job = db.scalar(select(Job).options(selectinload(Job.clips)).where(Job.id == job_id))
                    if not job:
                        yield {"event": "error", "data": json.dumps({"error": "Job not found"})}
                        break

                    for clip in job.clips:
                        if clip.status in ("READY", "APPROVED", "FAILED") and clip.id not in known_ready_clips:
                            known_ready_clips.add(clip.id)
                            yield {
                                "event": "clip_ready",
                                "data": json.dumps({
                                    "type": "clip_ready",
                                    "job_id": job.id,
                                    "clip": ClipOut.model_validate(clip).model_dump(mode="json"),
                                }),
                            }

                    snap = json.dumps({
                        "type": "progress",
                        "job_id": job.id,
                        "status": job.status,
                        "stage": job.stage,
                        "progress_pct": job.progress_pct,
                        "message": job.message,
                        "failed_stage": job.failed_stage,
                        "error_message": job.error_message,
                        "transcript_cached": job.transcript_cached,
                    })
                    if snap != last_snap:
                        last_snap = snap
                        yield {"event": "progress", "data": snap}

                    if job.status in ("COMPLETED", "FAILED"):
                        break
                finally:
                    db.close()

                await asyncio.sleep(0.5)
        finally:
            if pubsub is not None:
                await pubsub.close()
            if redis_client is not None:
                await redis_client.close()

    return EventSourceResponse(event_gen())


@app.get("/api/media/{media_path:path}")
def serve_media(media_path: str, settings: Settings = Depends(get_settings)):
    target = (settings.storage_root / media_path.lstrip("/")).resolve()
    if not str(target).startswith(str(settings.storage_root.resolve())):
        raise HTTPException(status_code=400, detail="Invalid media path")
    if not target.exists():
        raise HTTPException(status_code=404, detail="Media file not found")
    return FileResponse(target)
