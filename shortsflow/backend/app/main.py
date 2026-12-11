import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
import hashlib
import html
import json
import logging
from pathlib import Path
import shutil
import secrets
import threading
from typing import AsyncGenerator
import uuid

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload
from sse_starlette.sse import EventSourceResponse

from app.config import Settings, get_settings
from app.database import SessionLocal, get_db, init_db
from app.models import AutopilotRun, Clip, Job, Notification, TranscriptCache, YouTubeToken
from app.pipeline.audio import probe_url_metadata
from app.pipeline.captions import CAPTION_PRESETS, build_ass_subtitles
from app.pipeline.orchestrator import (
    build_reframe_filter,
    join_notes,
    load_brand_kit,
    plan_caption_mask,
    plan_layout,
    rerender_clip_with_template,
    run_job_pipeline,
)
from app.pipeline.render import output_dimensions, render_single_clip, render_studio_clip
from app.pipeline.timeline import build_keep_ranges, remap_words, total_duration
from app.schemas import (
    AutomationSettingsOut,
    AutomationSettingsUpdate,
    AuthStatus,
    AutopilotRunOut,
    AutoScheduleRequest,
    ChangePasswordRequest,
    ClipOut,
    ClipRerenderRequest,
    ClipUpdate,
    CreateJobFromPathOrUrl,
    CustomClipRequest,
    DashboardSummaryOut,
    EditorPreviewRequest,
    EditorPreviewResponse,
    JobOut,
    JobUpdate,
    MomentSearchHit,
    MomentSearchRequest,
    MomentSearchResponse,
    NotificationOut,
    PasswordRequest,
    ProbeUrlRequest,
    ProbeUrlResponse,
    RescheduleClipRequest,
    SaveEditorStateRequest,
    SeoSuggestions,
    ScheduleClipRequest,
    SilenceDetectResponse,
    SilenceInterval,
    StudioExportRequest,
    JobLayout,
    StudioExportResponse,
    SubtitleMode,
)
from app.services import auth
from app.services.autopilot import scan_watch_folder
from app.services.search import search_transcript_moments, warm_up_embedder
from app.services.seo import clean_tags, generate_seo
from app.services.silence import detect_silence_intervals
from app.services.youtube import (
    build_oauth_flow,
    count_posts_on_date,
    find_next_available_slot,
    get_or_create_settings,
    get_youtube_connection_status,
    publish_due_clips,
    resolve_zone,
    save_youtube_credentials,
    upload_short_to_youtube,
    verify_youtube_connection,
)
from app.workers.tasks import run_job_task

logger = logging.getLogger(__name__)
ALLOWED_EXTS = {".mp4", ".mov", ".webm"}
BROLL_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".mp4", ".mov", ".webm"}
# Only these storage sub-folders are served by /api/media. The storage root also holds
# shortsflow.db (YouTube OAuth tokens), so it must never be served wholesale.
MEDIA_DIRS = {"clips", "broll", "jobs"}
MEDIA_BLOCKED_SUFFIXES = {".db", ".sqlite", ".sqlite3", ".db-journal", ".wal", ".env", ".json", ".ass"}
# OAuth `state` -> PKCE code_verifier for in-flight YouTube connections (single-process local app).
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
    tick = 0
    while not stop_event.wait(15.0):
        tick += 1
        cfg = get_settings()
        if not cfg.LOCAL_BACKGROUND_DISPATCH:
            continue
        db = SessionLocal()
        try:
            auto = get_or_create_settings(db, cfg)
            if auto.autopilot_enabled:
                scan_watch_folder(db, cfg, lambda jid: _dispatch_job(jid))
            if tick % 4 == 0:  # about once a minute: upload scheduled clips to YouTube
                publish_due_clips(db, cfg)
        except Exception as exc:
            logger.warning("Background loop tick error: %s", exc)
        finally:
            db.close()


def recover_interrupted_jobs() -> int:
    """
    In local mode jobs run in threads inside this process, so any job still "in progress" at startup was
    killed by a restart and would otherwise spin forever. Mark it FAILED at its stage so Retry resumes it.
    """
    db = SessionLocal()
    try:
        stuck = list(db.scalars(select(Job).where(Job.status.not_in(("COMPLETED", "FAILED")))))
        for job in stuck:
            stage = job.status if job.status in ("INGEST", "TRANSCRIBE", "MOMENTS", "RENDER") else "INGEST"
            job.failed_stage = stage
            job.error_message = "Interrupted by a server restart. Click Retry to resume."
            job.message = f"Interrupted at {stage}"
            job.status = "FAILED"
            for clip in job.clips:
                if clip.status in ("PENDING", "RENDERING"):
                    clip.status = "FAILED"
                    clip.error_message = "Render interrupted by a server restart."
        db.commit()
        return len(stuck)
    finally:
        db.close()


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    cfg = get_settings()
    with SessionLocal() as db:
        auth.load_state(db, cfg)
    if cfg.LOCAL_BACKGROUND_DISPATCH:
        recovered = recover_interrupted_jobs()
        if recovered:
            logger.warning("Marked %d interrupted job(s) as failed; use Retry to resume them.", recovered)
    cfg.storage_root.mkdir(parents=True, exist_ok=True)
    Path(cfg.WATCH_DIR).mkdir(parents=True, exist_ok=True)
    if cfg.SEARCH_EMBEDDINGS == "auto":
        warm_up_embedder()
    stop_event = threading.Event()
    if cfg.LOCAL_BACKGROUND_DISPATCH:
        threading.Thread(target=_autopilot_loop, args=(stop_event,), daemon=True).start()
    yield
    stop_event.set()


app = FastAPI(title="ShortsFlow API", version="1.0.0", lifespan=lifespan)

_cfg = get_settings()
# Added first so CORSMiddleware (added next, so outermost) also puts CORS headers on 401/403 answers.
app.add_middleware(auth.AuthMiddleware, get_settings=get_settings, session_factory=SessionLocal)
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
        "youtube_oauth_configured": bool(cfg.GOOGLE_CLIENT_ID and cfg.GOOGLE_CLIENT_SECRET),
        "redis_mode": not cfg.LOCAL_BACKGROUND_DISPATCH,
    }


# === Login ===

def _set_session(request: Request, response: Response) -> None:
    response.set_cookie(
        auth.COOKIE_NAME, auth.STATE.issue(), max_age=auth.SESSION_SECONDS, httponly=True, samesite="lax",
        secure=auth.is_https(request.scope), path="/",
    )


def _check_new_password(password: str) -> None:
    if len(password) < auth.MIN_PASSWORD_LENGTH:
        raise HTTPException(status_code=400, detail=f"Use at least {auth.MIN_PASSWORD_LENGTH} characters.")


@app.get("/api/auth/status", response_model=AuthStatus)
def auth_status(request: Request, settings: Settings = Depends(get_settings)) -> AuthStatus:
    state = auth.STATE
    enabled = settings.AUTH_ENABLED
    return AuthStatus(
        authenticated=(not enabled) or state.valid(auth.session_cookie(request.scope)),
        password_set=state.password_set or not enabled,
        can_setup=enabled and not state.password_set and auth.is_direct_local(request.scope),
        password_from_env=bool(state.env_password),
    )


@app.post("/api/auth/setup", response_model=AuthStatus)
def auth_setup(
    payload: PasswordRequest, request: Request, response: Response,
    db: Session = Depends(get_db), settings: Settings = Depends(get_settings),
) -> AuthStatus:
    """Create the password. Only once, and only from a browser on the PC that runs ShortsFlow."""
    if auth.STATE.password_set:
        raise HTTPException(status_code=409, detail="A password already exists. Log in instead.")
    if not auth.is_direct_local(request.scope):
        raise HTTPException(status_code=403, detail="Create the password on the PC running ShortsFlow (http://localhost:8010).")
    _check_new_password(payload.password)
    auth.save_password(db, payload.password)
    _set_session(request, response)
    return AuthStatus(authenticated=True, password_set=True, can_setup=False, password_from_env=False)


@app.post("/api/auth/login", response_model=AuthStatus)
def auth_login(payload: PasswordRequest, request: Request, response: Response) -> AuthStatus:
    state = auth.STATE
    if not state.password_set:
        raise HTTPException(status_code=409, detail="No password yet. Create one on the PC running ShortsFlow.")
    key = auth.client_key(request.scope)
    wait = state.locked_for(key)
    if wait:
        raise HTTPException(status_code=429, detail=f"Too many wrong passwords. Try again in {wait // 60 + 1} min.")
    if not state.check_password(payload.password):
        state.record_failure(key)
        raise HTTPException(status_code=401, detail="Wrong password.")
    state.clear_failures(key)
    _set_session(request, response)
    return AuthStatus(authenticated=True, password_set=True, can_setup=False, password_from_env=bool(state.env_password))


@app.post("/api/auth/logout")
def auth_logout(response: Response) -> dict:
    response.delete_cookie(auth.COOKIE_NAME, path="/")
    return {"ok": True}


@app.post("/api/auth/password", response_model=AuthStatus)
def auth_change_password(
    payload: ChangePasswordRequest, request: Request, response: Response, db: Session = Depends(get_db),
) -> AuthStatus:
    """Change the password. Every other logged-in device is signed out."""
    state = auth.STATE
    if not state.valid(auth.session_cookie(request.scope)):
        raise HTTPException(status_code=401, detail="Log in to use ShortsFlow.")
    if state.env_password:
        raise HTTPException(status_code=400, detail="The password comes from APP_PASSWORD in .env. Change it there.")
    key = auth.client_key(request.scope)
    if state.locked_for(key):
        raise HTTPException(status_code=429, detail="Too many wrong passwords. Try again later.")
    if not state.check_password(payload.current_password):
        state.record_failure(key)
        raise HTTPException(status_code=401, detail="The current password is wrong.")
    _check_new_password(payload.new_password)
    auth.save_password(db, payload.new_password)
    _set_session(request, response)
    return AuthStatus(authenticated=True, password_set=True, can_setup=False, password_from_env=False)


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
    subtitle_mode: SubtitleMode = Form("generate"),
    reframe_mode: JobLayout = Form("single"),
    auto_publish: bool = Form(False),
    privacy_status: str = Form("public"),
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
        subtitle_mode=subtitle_mode,
        reframe_mode=reframe_mode,
        auto_publish=auto_publish,
        privacy_status=privacy_status if privacy_status in ("public", "unlisted", "private") else "public",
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


@app.post("/api/jobs/probe-url", response_model=ProbeUrlResponse)
def probe_job_url(payload: ProbeUrlRequest) -> ProbeUrlResponse:
    """Inspect a public or user-authorized video URL for title, thumbnail, and duration preview."""
    try:
        info = probe_url_metadata(payload.url)
        return ProbeUrlResponse(**info)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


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
        url_val = payload.source_input.strip()
        if not (url_val.startswith("http://") or url_val.startswith("https://")):
            raise HTTPException(status_code=400, detail="Enter a valid http:// or https:// video URL.")
        title = payload.title or "Owned URL Import"

    job = Job(
        title=title,
        source_type=payload.source_type,
        source_input=payload.source_input.strip(),
        num_clips=payload.num_clips,
        clip_length=payload.clip_length,
        caption_template=payload.caption_template,
        language=payload.language,
        subtitle_mode=payload.subtitle_mode,
        reframe_mode=payload.reframe_mode,
        auto_publish=payload.auto_publish,
        privacy_status=payload.privacy_status,
        source_thumbnail=payload.source_thumbnail,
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


@app.patch("/api/jobs/{job_id}", response_model=JobOut)
def update_job(job_id: str, req: JobUpdate, db: Session = Depends(get_db)) -> JobOut:
    """Update mutable project metadata such as title."""
    job = db.scalar(select(Job).options(selectinload(Job.clips)).where(Job.id == job_id))
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    job.title = req.title
    db.commit()
    db.refresh(job)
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
    if payload.tags is not None:
        clip.tags = clean_tags(payload.tags)
    if payload.approved is True and clip.status == "READY":
        clip.status = "APPROVED"
    elif payload.approved is False and clip.status == "APPROVED":
        clip.status = "READY"
    db.commit()
    db.refresh(clip)
    return ClipOut.model_validate(clip)


@app.post("/api/clips/{clip_id}/seo", response_model=SeoSuggestions)
def suggest_clip_seo(
    clip_id: str,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> SeoSuggestions:
    """Write title options, a description, tags and hashtags for the clip. Nothing is applied until saved."""
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    job = db.get(Job, clip.job_id)
    text_ = " ".join(str(w.get("word", "")).strip() for w in (clip.words or [])).strip()
    try:
        result = generate_seo(
            clip_text=text_, video_title=(job.title if job else "") or "", current_title=clip.title,
            reason=clip.reason, language=(job.language if job else "en") or "en",
            api_key=settings.ANTHROPIC_API_KEY, model=settings.CLAUDE_MODEL,
            groq_api_key=settings.GROQ_API_KEY,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    clip.seo = result
    db.commit()
    return SeoSuggestions(**result)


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


@app.get("/api/clips/{clip_id}", response_model=ClipOut)
def get_clip(clip_id: str, db: Session = Depends(get_db)) -> ClipOut:
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    return ClipOut.model_validate(clip)


@app.put("/api/clips/{clip_id}/editor-state", response_model=ClipOut)
def save_clip_editor_state(
    clip_id: str,
    payload: SaveEditorStateRequest,
    db: Session = Depends(get_db),
) -> ClipOut:
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    # Trims are relative to the clip and live in editor_state. start_sec/end_sec are positions in the
    # source video: writing a relative trim there moved the clip to the start of the video.
    state = dict(payload.editor_state)
    if payload.trim_start is not None:
        state["trim_start"] = payload.trim_start
    if payload.trim_end is not None:
        state["trim_end"] = payload.trim_end
    clip.editor_state = state
    if payload.hook_title is not None:
        clip.hook_title = payload.hook_title
    if payload.title is not None:
        clip.title = payload.title
    db.commit()
    db.refresh(clip)
    return ClipOut.model_validate(clip)


@app.post("/api/clips/{clip_id}/detect-silence", response_model=SilenceDetectResponse)
def detect_clip_silence(
    clip_id: str,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> SilenceDetectResponse:
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    job = db.get(Job, clip.job_id)
    if not job or not job.video_path:
        raise HTTPException(status_code=404, detail="Job or video not found")

    src_video = settings.resolve_path(job.video_path) if job.video_path else None
    target_path = src_video if (src_video and src_video.exists()) else None
    audio_start = clip.start_sec
    if target_path is None and clip.video_path:
        clip_file = settings.resolve_path(clip.video_path)
        if clip_file.exists():
            target_path = clip_file
            audio_start = 0.0
    if target_path is None:
        raise HTTPException(status_code=404, detail="Source video is no longer on disk")

    intervals, total_sec = detect_silence_intervals(
        video_or_audio_path=target_path,
        start_sec=audio_start,
        duration=max(0.5, clip.end_sec - clip.start_sec),
    )
    return SilenceDetectResponse(
        silence_intervals=[SilenceInterval(**i) for i in intervals],
        total_silence_sec=total_sec,
    )


@app.post("/api/clips/{clip_id}/export-studio", response_model=StudioExportResponse)
def export_studio_clip(
    clip_id: str,
    payload: StudioExportRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> StudioExportResponse:
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    job = db.get(Job, clip.job_id)
    if not job or not job.video_path:
        raise HTTPException(status_code=404, detail="Job or source video not found")

    src_video = settings.resolve_path(job.video_path)
    if not src_video.exists():
        raise HTTPException(status_code=404, detail="Source video is no longer on disk")

    out_w, out_h = output_dimensions(payload.resolution, payload.aspect_ratio)
    # Stacked layouts (split, gaming) are vertical; square/landscape exports use the full-frame fit layout.
    reframe = payload.reframe_mode
    if reframe in ("split", "gaming") and payload.aspect_ratio != "9:16":
        reframe = "fit"
    cuts = [(c.start, c.end) for c in payload.cuts]
    keeps = build_keep_ranges(max(0.5, clip.end_sec - clip.start_sec), payload.trim_start, payload.trim_end, cuts)
    if not keeps:
        raise HTTPException(status_code=400, detail="Every part of this clip is cut. Restore at least one section before exporting.")
    # The render starts at the first kept moment, so tracking and captions must use the same zero point.
    used_start, used_end = clip.start_sec + keeps[0][0], clip.start_sec + keeps[-1][1]
    # Look at the whole clip (a short trim has too little text), exactly like the preview does. Without
    # new captions the source's own stay visible.
    mask_band = None
    if payload.burn_captions:
        mask_band, _ = plan_caption_mask(src_video, clip.start_sec, clip.end_sec, payload.subtitle_mode)
    cam_rect, _ = plan_layout(src_video, used_start, used_end, reframe)
    crop_filter = build_reframe_filter(
        src_video, job, used_start, used_end,
        reframe_mode=reframe, manual_center_x=payload.manual_center_x, out_w=out_w, out_h=out_h,
        mask_band=mask_band, cam_rect=cam_rect,
    )

    if payload.words is not None:
        # Bring every word to clip-relative time (the Studio editor already sends it that way).
        offset = 0.0 if payload.words_relative else -clip.start_sec
        words_to_use = [
            {**w, "word": str(w.get("word") or w.get("text") or ""),
             "start": float(w.get("start", 0.0)) + offset, "end": float(w.get("end", 0.0)) + offset}
            for w in payload.words
        ]
    else:
        words_to_use = [
            {**w, "start": float(w["start"]) - clip.start_sec, "end": float(w["end"]) - clip.start_sec}
            for w in (clip.words or [])
        ]
    words_to_use = remap_words(words_to_use, keeps)
    brand = load_brand_kit(db)
    if payload.caption_style is not None:
        brand = {**(brand or {}), **payload.caption_style.model_dump(exclude_unset=True)}
    ass_text = ""
    if payload.burn_captions:
        # Keep the subtitle canvas the same shape as the output (1080 wide) so text is never stretched.
        ass_text = build_ass_subtitles(
            words=words_to_use,
            clip_start_sec=0.0,
            clip_end_sec=total_duration(keeps),
            hook_title=clip.hook_title,
            template=payload.caption_preset,
            subtitle_mode=payload.subtitle_mode,
            include_hook_banner=False,
            play_res_x=1080,
            play_res_y=int(round(1080 * out_h / out_w)),
            brand=brand,
        )

    out_name = f"{clip.id}_studio_{payload.resolution}_{payload.fps}fps.mp4"
    rel_mp4 = f"clips/{job.id}/{out_name}"
    rel_jpg = f"clips/{job.id}/{clip.id}_studio.jpg"
    abs_mp4 = settings.storage_root / rel_mp4
    abs_jpg = settings.storage_root / rel_jpg

    out_file, thumb_file, meta = render_studio_clip(
        source_video=src_video,
        clip_start_sec=clip.start_sec,
        clip_end_sec=clip.end_sec,
        trim_start=payload.trim_start,
        trim_end=payload.trim_end,
        crop_filter=crop_filter,
        ass_content=ass_text,
        output_mp4=abs_mp4,
        thumb_jpg=abs_jpg,
        work_dir=settings.storage_root / "work" / job.id,
        clip_id=clip.id,
        resolution=payload.resolution,
        aspect_ratio=payload.aspect_ratio,
        fps=payload.fps,
        burn_captions=payload.burn_captions,
        broll_items=payload.broll_items,
        sfx_markers=payload.sfx_markers,
        storage_root=settings.storage_root,
        cuts=cuts,
    )

    clip.video_path = rel_mp4
    if thumb_file:
        clip.thumbnail_path = rel_jpg
    clip.status = "READY"
    db.commit()

    return StudioExportResponse(
        status="COMPLETED",
        video_url=f"/api/media/{rel_mp4}",
        thumbnail_url=f"/api/media/{rel_jpg}" if thumb_file else None,
        width=meta.get("width", 1080),
        height=meta.get("height", 1920),
        fps=payload.fps,
        duration=meta.get("duration", 0.0),
        size_bytes=meta.get("size", abs_mp4.stat().st_size),
    )


@app.post("/api/clips/{clip_id}/editor-preview", response_model=EditorPreviewResponse)
def render_editor_preview(
    clip_id: str,
    payload: EditorPreviewRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> EditorPreviewResponse:
    """Small, uncut, caption-free render of the clip for the editor, which draws captions and cuts itself."""
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    job = db.get(Job, clip.job_id)
    src_video = settings.resolve_path(job.video_path) if (job and job.video_path) else None
    if not src_video or not src_video.exists():
        if clip.video_path:
            rendered_file = settings.resolve_path(clip.video_path)
            if rendered_file.exists():
                return EditorPreviewResponse(
                    video_url=f"/api/media/{clip.video_path}",
                    duration=round(clip.end_sec - clip.start_sec, 3),
                    note="Original source video is missing; previewing the saved Short render.",
                )
        raise HTTPException(status_code=404, detail="Source video is no longer on disk")

    reframe = payload.reframe_mode
    if reframe in ("split", "gaming") and payload.aspect_ratio != "9:16":
        reframe = "fit"
    center = round(payload.manual_center_x, 2) if reframe == "manual" else 0.5
    out_w, out_h = {"9:16": (360, 640), "1:1": (360, 360), "16:9": (640, 360)}[payload.aspect_ratio]
    key = hashlib.sha1(
        f"v3|{clip.start_sec}|{clip.end_sec}|{payload.aspect_ratio}|{reframe}|{center}|"
        f"{payload.subtitle_mode == 'original'}".encode()
    ).hexdigest()[:10]
    rel_mp4 = f"clips/{job.id}/{clip.id}_preview_{key}.mp4"
    abs_mp4 = settings.storage_root / rel_mp4
    note: str | None = None
    if not abs_mp4.exists():
        mask_band, caption_note = plan_caption_mask(src_video, clip.start_sec, clip.end_sec, payload.subtitle_mode)
        cam_rect, layout_note = plan_layout(src_video, clip.start_sec, clip.end_sec, reframe)
        note = join_notes(layout_note, caption_note)
        crop_filter = build_reframe_filter(
            src_video, job, clip.start_sec, clip.end_sec,
            reframe_mode=reframe, manual_center_x=center, out_w=out_w, out_h=out_h,
            mask_band=mask_band, cam_rect=cam_rect,
        )
        # Render under a unique name, then move into place, so a half-written file is never served.
        tmp = abs_mp4.with_name(f"{abs_mp4.stem}_{uuid.uuid4().hex[:6]}.tmp.mp4")
        try:
            render_single_clip(
                source_video=src_video, start_sec=clip.start_sec, end_sec=clip.end_sec,
                crop_filter=crop_filter, ass_content="", output_mp4=tmp, thumb_jpg=None,
                work_dir=settings.storage_root / "work" / job.id, clip_id=clip.id,
                out_w=out_w, out_h=out_h, fps=24, preview_mode=True,
            )
            if not abs_mp4.exists():  # an identical request may have finished first
                tmp.replace(abs_mp4)
        finally:
            tmp.unlink(missing_ok=True)
    return EditorPreviewResponse(
        video_url=f"/api/media/{rel_mp4}", duration=round(clip.end_sec - clip.start_sec, 3), note=note,
    )


@app.post("/api/upload-broll")
async def upload_broll_file(
    file: UploadFile = File(...),
    settings: Settings = Depends(get_settings),
) -> dict:
    ext = Path(file.filename or "").suffix.lower()
    if ext not in BROLL_EXTS:
        raise HTTPException(status_code=400, detail="B-roll must be an image (JPG, PNG, WEBP, GIF) or video (MP4, MOV, WEBM).")
    broll_dir = settings.storage_root / "broll"
    broll_dir.mkdir(parents=True, exist_ok=True)
    filename = f"{uuid.uuid4().hex[:12]}{ext}"
    target = broll_dir / filename
    with open(target, "wb") as f:
        while chunk := await file.read(1024 * 1024):
            f.write(chunk)
    return {
        "media_url": f"/api/media/broll/{filename}",
        "label": file.filename or "Uploaded B-Roll",
        "size": target.stat().st_size,
    }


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
    # Studio exports ({clip_id}_studio_*.mp4 / .jpg) and the plain render sit next to each other.
    clip_dir = settings.storage_root / "clips" / clip.job_id
    if clip_dir.is_dir():
        for leftover in clip_dir.glob(f"{clip.id}*"):
            leftover.unlink(missing_ok=True)
    db.delete(clip)
    db.commit()
    return {"deleted": clip_id}


@app.delete("/api/jobs/{job_id}")
def delete_job(
    job_id: str,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Delete a project/job along with its source video, audio, rendered clips, and DB rows."""
    job = db.get(Job, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    for folder in (
        settings.storage_root / "jobs" / job_id,
        settings.storage_root / "clips" / job_id,
        settings.storage_root / "work" / job_id,
    ):
        if folder.is_dir():
            shutil.rmtree(folder, ignore_errors=True)
    for run in db.scalars(select(AutopilotRun).where(AutopilotRun.job_id == job_id)):
        db.delete(run)
    db.delete(job)
    db.commit()
    return {"deleted": job_id}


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
    """Render a user-picked moment (e.g. a semantic search hit) as a new clip on this job."""
    job = db.scalar(select(Job).options(selectinload(Job.clips)).where(Job.id == job_id))
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if not job.video_path or not settings.resolve_path(job.video_path).exists():
        raise HTTPException(status_code=400, detail="Source video not available on disk")
    if payload.end_sec - payload.start_sec < 1.0:
        raise HTTPException(status_code=400, detail="Moment must be at least 1 second long")
    if job.duration_sec and payload.start_sec >= job.duration_sec:
        raise HTTPException(status_code=400, detail="Moment starts after the end of the video")
    end_sec = min(payload.end_sec, job.duration_sec) if job.duration_sec else payload.end_sec

    words: list[dict] = []
    if job.file_sha256:
        cached = db.scalar(
            select(TranscriptCache).where(
                TranscriptCache.file_sha256 == job.file_sha256,
                TranscriptCache.language == job.language,
            )
        )
        if cached:
            words = [
                w for w in (cached.words or [])
                if float(w.get("end", 0)) > payload.start_sec and float(w.get("start", 0)) < end_sec
            ]

    rank = max((c.rank for c in job.clips), default=0) + 1
    hook = payload.hook_title or f"Custom Highlight #{rank}"
    clip_title = payload.title or f"{job.title} - Clip #{rank}"
    clip_desc = f"{hook}\n\nFrom: {job.title}"
    clip_hashtags = ["#Shorts"]
    clip_tags: list[str] = []
    clip_seo: dict | None = None
    clip_text = " ".join(str(w.get("word", "")).strip() for w in words).strip()
    if clip_text:
        try:
            clip_seo = generate_seo(
                clip_text=clip_text,
                video_title=job.title or "",
                current_title=clip_title,
                reason="Picked manually from transcript search",
                language=job.language or "en",
                api_key=settings.ANTHROPIC_API_KEY,
                model=settings.CLAUDE_MODEL,
                groq_api_key=settings.GROQ_API_KEY,
            )
            if not payload.title and clip_seo.get("titles"):
                clip_title = clip_seo["titles"][0][:95]
            if clip_seo.get("description"):
                clip_desc = clip_seo["description"]
            if clip_seo.get("hashtags"):
                clip_hashtags = clip_seo["hashtags"]
            if clip_seo.get("tags"):
                clip_tags = clip_seo["tags"]
        except Exception as exc:
            logger.debug("Custom moment SEO enrichment skipped (%s)", exc)

    new_clip = Clip(
        job_id=job.id,
        rank=rank,
        start_sec=payload.start_sec,
        end_sec=end_sec,
        virality_score=0,  # user-picked, not AI-scored
        hook_title=hook,
        title=clip_title,
        description=clip_desc,
        hashtags=clip_hashtags,
        tags=clip_tags,
        seo=clip_seo,
        reason="Picked manually from transcript search",
        caption_template=payload.caption_template,
        words=words,
        status="RENDERING",
    )
    db.add(new_clip)
    db.commit()
    db.refresh(new_clip)

    try:
        rerender_clip_with_template(
            db=db, settings=settings, clip=new_clip, job=job,
            subtitle_mode=job.subtitle_mode or "generate",
            reframe_mode=job.reframe_mode or "single",
        )
    except Exception as exc:
        logger.exception("Failed to render custom moment clip")
        new_clip.status = "FAILED"
        new_clip.error_message = str(exc)[:1000]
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

    # The limit is per calendar day in the creator's time zone, not per UTC day.
    local_day = target_dt.astimezone(resolve_zone(cfg.timezone)).date()
    existing_count = count_posts_on_date(db, local_day, exclude_clip_id=clip.id, tz_name=cfg.timezone)
    if existing_count >= cfg.daily_post_limit:
        raise HTTPException(
            status_code=400,
            detail=f"Daily posting limit ({cfg.daily_post_limit}/day) reached for {local_day.isoformat()}.",
        )

    yt_status = get_youtube_connection_status(db, settings)
    clip.privacy_status = payload.privacy_status
    if payload.mode == "now":
        try:
            upload_short_to_youtube(db, settings, clip, publish_at=None, privacy_status=payload.privacy_status)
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
                upload_short_to_youtube(db, settings, clip, publish_at=target_dt, privacy_status=payload.privacy_status)
            except Exception as exc:
                clip.publish_error = str(exc)
        else:
            # publish_due_clips uploads it once YouTube is connected; until then nothing will be posted.
            clip.publish_error = "YouTube is not connected, so this will not be posted until you connect it in YouTube Schedule."
        db.commit()

    db.refresh(clip)
    return ClipOut.model_validate(clip)


@app.patch("/api/clips/{clip_id}/schedule", response_model=ClipOut)
def reschedule_clip(
    clip_id: str,
    payload: RescheduleClipRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ClipOut:
    """Edit the scheduled publish time or privacy setting of a clip."""
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    if clip.publish_status == "PUBLISHED":
        raise HTTPException(status_code=400, detail="Published Shorts cannot be rescheduled.")
    cfg = get_or_create_settings(db, settings)
    target_dt = payload.scheduled_at if payload.scheduled_at.tzinfo else payload.scheduled_at.replace(tzinfo=timezone.utc)
    local_day = target_dt.astimezone(resolve_zone(cfg.timezone)).date()
    if count_posts_on_date(db, local_day, exclude_clip_id=clip.id, tz_name=cfg.timezone) >= cfg.daily_post_limit:
        raise HTTPException(status_code=400, detail=f"Daily limit ({cfg.daily_post_limit}/day) reached for {local_day}.")
    clip.scheduled_at = target_dt
    clip.publish_status = "SCHEDULED"
    clip.approved = True
    clip.status = "APPROVED"
    clip.publish_error = None
    if payload.privacy_status:
        clip.privacy_status = payload.privacy_status
    db.commit()
    db.refresh(clip)
    return ClipOut.model_validate(clip)


@app.post("/api/clips/{clip_id}/retry-upload", response_model=ClipOut)
def retry_clip_upload(
    clip_id: str,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ClipOut:
    """Retry uploading a failed clip to YouTube (immediately if due, or preserving scheduled time)."""
    clip = db.get(Clip, clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    try:
        upload_short_to_youtube(db, settings, clip, publish_at=clip.scheduled_at, privacy_status=clip.privacy_status)
    except Exception as exc:
        clip.publish_status = "FAILED"
        clip.publish_error = str(exc)[:1000]
        db.commit()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    db.refresh(clip)
    return ClipOut.model_validate(clip)


@app.post("/api/schedule/auto", response_model=list[ClipOut])
def auto_schedule_ready_clips(
    payload: AutoScheduleRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> list[ClipOut]:
    """Batch-schedule approved/ready unscheduled Shorts across configured daily slots without overlaps."""
    cfg = get_or_create_settings(db, settings)
    zone = resolve_zone(cfg.timezone)
    start_from: datetime | None = None
    if payload.start_date:
        try:
            d = datetime.strptime(payload.start_date, "%Y-%m-%d").date()
            parsed_start = datetime(d.year, d.month, d.day, 0, 0, 0, tzinfo=zone).astimezone(timezone.utc)
            start_from = max(parsed_start, datetime.now(timezone.utc))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="start_date must be YYYY-MM-DD") from exc

    query = select(Clip).where(
        Clip.status.in_(["READY", "APPROVED"]),
        Clip.video_path.is_not(None),
        Clip.scheduled_at.is_(None),
    )
    if payload.clip_ids:
        query = query.where(Clip.id.in_(payload.clip_ids))
    candidates = list(db.scalars(query.order_by(Clip.created_at.asc(), Clip.rank.asc())))
    privacy = payload.privacy_status or cfg.default_privacy or "public"
    scheduled_clips: list[Clip] = []
    for clip in candidates:
        slot = find_next_available_slot(
            db,
            daily_limit=cfg.daily_post_limit,
            preferred_hour=cfg.default_publish_hour,
            start_from=start_from,
            tz_name=cfg.timezone,
            time_slots=list(cfg.daily_time_slots or []),
            preferred_days=list(cfg.preferred_days or []),
        )
        clip.approved = True
        clip.status = "APPROVED"
        clip.scheduled_at = slot
        clip.publish_status = "SCHEDULED"
        clip.privacy_status = privacy
        clip.publish_error = None
        db.commit()
        scheduled_clips.append(clip)

    if scheduled_clips and cfg.auto_upload and get_youtube_connection_status(db, settings)["connected"]:
        try:
            publish_due_clips(db, settings)
        except Exception as exc:
            logger.debug("Auto-schedule immediate upload pass warning (%s)", exc)

    return [ClipOut.model_validate(c) for c in scheduled_clips]


@app.get("/api/dashboard/summary", response_model=DashboardSummaryOut)
def dashboard_summary(
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> DashboardSummaryOut:
    jobs = list(db.scalars(select(Job)))
    clips = list(db.scalars(select(Clip).order_by(Clip.created_at.desc())))
    upcoming = [
        ClipOut.model_validate(c)
        for c in sorted(
            [c for c in clips if c.publish_status == "SCHEDULED" and c.scheduled_at is not None],
            key=lambda x: x.scheduled_at or datetime.max.replace(tzinfo=timezone.utc),
        )[:8]
    ]
    history = [
        ClipOut.model_validate(c)
        for c in clips
        if c.publish_status in ("PUBLISHED", "SCHEDULED", "FAILED")
    ][:15]
    notes = list(db.scalars(select(Notification).order_by(Notification.created_at.desc()).limit(20)))
    return DashboardSummaryOut(
        youtube=get_youtube_connection_status(db, settings),
        stats={
            "total_jobs": len(jobs),
            "processing_jobs": sum(1 for j in jobs if j.status not in ("COMPLETED", "FAILED")),
            "total_clips": len(clips),
            "ready_clips": sum(1 for c in clips if c.status in ("READY", "APPROVED")),
            "scheduled_clips": sum(1 for c in clips if c.publish_status == "SCHEDULED"),
            "published_clips": sum(1 for c in clips if c.publish_status == "PUBLISHED"),
            "failed_uploads": sum(1 for c in clips if c.publish_status == "FAILED"),
            "unread_notifications": sum(1 for n in notes if not n.read),
        },
        upcoming=upcoming,
        history=history,
        notifications=[NotificationOut.model_validate(n) for n in notes],
    )


@app.post("/api/notifications/read-all")
def mark_all_notifications_read(db: Session = Depends(get_db)) -> dict:
    for n in db.scalars(select(Notification).where(Notification.read.is_(False))):
        n.read = True
    db.commit()
    return {"ok": True}


@app.post("/api/notifications/{notification_id}/read")
def mark_notification_read(notification_id: str, db: Session = Depends(get_db)) -> dict:
    note = db.get(Notification, notification_id)
    if note:
        note.read = True
        db.commit()
    return {"ok": True}


@app.get("/api/youtube/status")
def youtube_status(db: Session = Depends(get_db), settings: Settings = Depends(get_settings)) -> dict:
    return get_youtube_connection_status(db, settings)


@app.post("/api/youtube/verify")
def youtube_verify(db: Session = Depends(get_db), settings: Settings = Depends(get_settings)) -> dict:
    return verify_youtube_connection(db, settings)


@app.get("/api/youtube/auth-url")
def youtube_auth_url(settings: Settings = Depends(get_settings)) -> dict:
    try:
        state = secrets.token_urlsafe(24)
        flow = build_oauth_flow(settings, state=state)
        auth_url, _ = flow.authorization_url(
            access_type="offline",
            include_granted_scopes="true",
            prompt="consent",
        )
        if len(_oauth_states) > 50:  # abandoned attempts; keep the map bounded
            _oauth_states.clear()
        # The auth URL carries a PKCE challenge, so the callback needs this exact verifier.
        _oauth_states[state] = flow.code_verifier or ""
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
    if state not in _oauth_states:
        raise HTTPException(status_code=400, detail="OAuth state is missing or expired. Start Connect YouTube again.")
    code_verifier = _oauth_states.pop(state) or None
    try:
        flow = build_oauth_flow(settings, code_verifier=code_verifier, state=state)
        flow.fetch_token(code=code)
        creds = flow.credentials
        token_row = save_youtube_credentials(db, settings, creds)
        return HTMLResponse(
            "<html><body style='background:#0e0e10;color:#fff;font-family:sans-serif;padding:40px'>"
            f"<h2>YouTube Connected: {html.escape(token_row.channel_title)}</h2>"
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
async def stream_job_progress(job_id: str) -> EventSourceResponse:
    """SSE stream emitting live stage progress and each finished clip immediately."""

    async def event_gen() -> AsyncGenerator[dict, None]:
        # Reads job state from the database, which the API, Celery worker and local threads all share.
        # (The old Redis branch forwarded worker events that carried only clip_id, so clip cards never
        # appeared live in Docker mode.)
        sent_clip_states: dict[str, str] = {}
        last_snap = ""
        while True:
            db = SessionLocal()
            try:
                job = db.scalar(select(Job).options(selectinload(Job.clips)).where(Job.id == job_id))
                if not job:
                    yield {"event": "error", "data": json.dumps({"error": "Job not found"})}
                    break

                for clip in job.clips:
                    if clip.status in ("READY", "APPROVED", "FAILED") and sent_clip_states.get(clip.id) != clip.status:
                        sent_clip_states[clip.id] = clip.status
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

            await asyncio.sleep(0.75)

    return EventSourceResponse(event_gen())


@app.get("/api/media/{media_path:path}")
def serve_media(
    media_path: str,
    download: str | None = Query(None, description="If set, sent as an attachment with this filename"),
    settings: Settings = Depends(get_settings),
):
    root = settings.storage_root.resolve()
    target = (root / media_path.lstrip("/")).resolve()
    # is_relative_to (not a string prefix check, which also matched sibling folders like storage2/).
    if not target.is_relative_to(root) or target == root:
        raise HTTPException(status_code=400, detail="Invalid media path")
    rel = target.relative_to(root)
    if rel.parts[0] not in MEDIA_DIRS or target.suffix.lower() in MEDIA_BLOCKED_SUFFIXES:
        raise HTTPException(status_code=404, detail="Media file not found")
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Media file not found")
    if download:
        # The <a download> attribute is ignored cross-origin (UI :3010, API :8010), so the server decides.
        safe = "".join(ch for ch in download if ch.isalnum() or ch in "-_. ")[:100].strip() or target.name
        if not safe.lower().endswith(target.suffix.lower()):
            safe += target.suffix
        return FileResponse(target, filename=safe)
    return FileResponse(target)


FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"


class _FrontendFiles(StaticFiles):
    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        if response.headers.get("content-type", "").startswith("text/html"):
            response.headers["Cache-Control"] = "no-cache"  # a new build must show up on the next visit
        return response


def mount_frontend(target_app: FastAPI, dist: Path) -> bool:
    """Serve the built UI (npm run build) at /, so one port runs everything. Call after all API routes."""
    if not (dist / "index.html").is_file():
        return False
    target_app.mount("/", _FrontendFiles(directory=dist, html=True), name="frontend")
    return True


mount_frontend(app, FRONTEND_DIST)
