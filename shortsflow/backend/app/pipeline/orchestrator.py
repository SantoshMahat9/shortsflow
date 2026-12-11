from collections.abc import Callable
import logging
from pathlib import Path

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.config import Settings
from app.models import AutomationSettings, Clip, Job
from app.pipeline.audio import (
    compute_file_sha256,
    download_owned_url,
    extract_audio_16k_mono,
    probe_video,
)
from app.pipeline.captions import build_ass_subtitles, detect_burned_caption_band
from app.pipeline.crop import build_caption_mask_filter, build_ffmpeg_crop_filter, detect_smoothed_crop_path
from app.pipeline.gaming import build_gaming_filter, detect_facecam_region
from app.pipeline.moments import find_moments_parallel
from app.pipeline.render import render_clips_parallel, render_single_clip
from app.pipeline.transcribe import transcribe_with_cache

logger = logging.getLogger(__name__)

STAGES = ["INGEST", "TRANSCRIBE", "MOMENTS", "RENDER"]


def _emit(
    db: Session,
    job: Job,
    status: str,
    stage: str,
    pct: int,
    message: str,
    publisher: Callable[[str, dict], None] | None,
    event_type: str = "progress",
    extra: dict | None = None,
) -> None:
    job.status = status
    job.stage = stage
    job.progress_pct = pct
    job.message = message
    db.commit()
    if publisher:
        payload = {
            "type": event_type,
            "job_id": job.id,
            "status": status,
            "stage": stage,
            "progress_pct": pct,
            "message": message,
            "failed_stage": job.failed_stage,
            "error_message": job.error_message,
            "transcript_cached": job.transcript_cached,
        }
        if extra:
            payload.update(extra)
        publisher(job.id, payload)


def load_brand_kit(db: Session) -> dict | None:
    """The saved Brand Kit (None until the user saves one in the Brand Kit tab)."""
    row = db.get(AutomationSettings, 1)
    return dict(row.brand_kit) if row is not None and row.brand_kit else None


def build_reframe_filter(
    src_video: Path,
    job: Job,
    start_sec: float,
    end_sec: float,
    reframe_mode: str = "single",
    manual_center_x: float = 0.5,
    out_w: int = 1080,
    out_h: int = 1920,
    mask_band: tuple[float, float] | None = None,
    cam_rect: tuple[float, float, float, float] | None = None,
) -> str:
    """
    FFmpeg video filter for a reframing layout (optionally blurring a burned-in caption band first):
    - single / auto-follow / gaming / sports: face- and scene-aware tracking crop
    - manual: fixed crop centred at manual_center_x (0..1)
    - split: two-speaker stacked layout; fit: whole frame over a blurred fill (no face detection needed)
    - gaming: facecam (cam_rect, from plan_layout) stacked over the gameplay; without a cam it falls back to fit
    """
    src_w = job.width or 1920
    src_h = job.height or 1080
    if reframe_mode == "gaming" and cam_rect is not None:
        crop = build_gaming_filter(src_w, src_h, cam_rect, out_w=out_w, out_h=out_h)
    elif reframe_mode in ("split", "fit", "gaming"):
        mode = "fit" if reframe_mode == "gaming" else reframe_mode
        crop = build_ffmpeg_crop_filter(src_w, src_h, [], out_w=out_w, out_h=out_h, reframe_mode=mode)
    else:
        if reframe_mode == "manual":
            centers = [(0.0, max(0.0, min(1.0, float(manual_center_x))))]
        else:
            centers = detect_smoothed_crop_path(
                video_path=src_video,
                start_sec=start_sec,
                end_sec=end_sec,
                sample_interval_sec=1.0,
            )
        crop = build_ffmpeg_crop_filter(src_w, src_h, centers, out_w=out_w, out_h=out_h)
    if mask_band is None:
        return crop
    return f"{build_caption_mask_filter(src_h, mask_band)}[cm_out];[cm_out]{crop}"


def plan_layout(
    src_video: Path, start_sec: float, end_sec: float, reframe_mode: str
) -> tuple[tuple[float, float, float, float] | None, str | None]:
    """For the gaming layout, find the facecam. Returns (cam_rect, note for the user)."""
    if reframe_mode != "gaming":
        return None, None
    cam = detect_facecam_region(src_video, start_sec, end_sec)
    if cam is None:
        return None, "No facecam found in this clip, so the whole gameplay frame was used (Fit layout)."
    corner = ("top" if cam[1] < 0.25 else "bottom" if cam[3] > 0.75 else "middle") + "-" + (
        "left" if cam[0] < 0.25 else "right" if cam[2] > 0.75 else "centre")
    return cam, f"Gaming layout: facecam ({corner}) on top, gameplay below."


def join_notes(*notes: str | None) -> str | None:
    text = " ".join(n for n in notes if n)
    return text or None


def plan_caption_mask(src_video: Path, start_sec: float, end_sec: float, subtitle_mode: str) -> tuple[tuple[float, float] | None, str | None]:
    """
    Find burned-in captions to blur whenever new captions are added ('generate' and 'replace'), so a video
    never shows two sets. Only 'original' keeps the source's captions, and it adds none of its own.
    Returns (band, note for the user).
    """
    if subtitle_mode == "original":
        return None, None
    # Very short clips show too few captions to recognise, so look at 30s or more around them.
    length = max(30.0, end_sec - start_sec)
    window_start = max(0.0, (start_sec + end_sec - length) / 2)
    band = detect_burned_caption_band(src_video, window_start, length)
    if band is None:
        return None, "No burned-in captions were found in this clip, so only new captions were added."
    where = "top" if band[1] <= 0.5 else "bottom"
    return band, f"Blurred the original captions ({where} {round((band[1] - band[0]) * 100)}% of the frame)."


def rerender_clip_with_template(
    db: Session,
    settings: Settings,
    clip: Clip,
    job: Job,
    reframe_mode: str = "single",
    subtitle_mode: str = "generate",
    include_hook_banner: bool = False,
    manual_center_x: float = 0.5,
) -> Clip:
    """Re-render a single clip with scene-aware smart reframing and single clean subtitle track."""
    if not job.video_path:
        raise ValueError("Source video is missing.")
    src_video = settings.resolve_path(job.video_path)
    if not src_video.exists():
        raise FileNotFoundError(f"Source video missing on disk: {src_video}")
    mask_band, caption_note = plan_caption_mask(src_video, clip.start_sec, clip.end_sec, subtitle_mode)
    cam_rect, layout_note = plan_layout(src_video, clip.start_sec, clip.end_sec, reframe_mode)
    note = join_notes(layout_note, caption_note)
    crop_filter = build_reframe_filter(
        src_video, job, clip.start_sec, clip.end_sec,
        reframe_mode=reframe_mode, manual_center_x=manual_center_x, mask_band=mask_band, cam_rect=cam_rect,
    )
    ass_text = build_ass_subtitles(
        words=list(clip.words or []),
        clip_start_sec=clip.start_sec,
        clip_end_sec=clip.end_sec,
        hook_title=clip.hook_title,
        template=clip.caption_template,
        subtitle_mode=subtitle_mode,
        include_hook_banner=include_hook_banner,
        brand=load_brand_kit(db),
    )
    rel_mp4 = f"clips/{job.id}/{clip.id}.mp4"
    rel_jpg = f"clips/{job.id}/{clip.id}.jpg"
    out_mp4, out_jpg = render_single_clip(
        source_video=src_video,
        start_sec=clip.start_sec,
        end_sec=clip.end_sec,
        crop_filter=crop_filter,
        ass_content=ass_text,
        output_mp4=settings.storage_root / rel_mp4,
        thumb_jpg=settings.storage_root / rel_jpg,
        work_dir=settings.storage_root / "work" / job.id,
        clip_id=clip.id,
        subtitle_mode=subtitle_mode,
    )
    clip.video_path = rel_mp4
    clip.thumbnail_path = rel_jpg if out_jpg else None
    clip.status = "READY"
    clip.error_message = None
    clip.render_note = note
    db.commit()
    db.refresh(clip)
    return clip


def run_job_pipeline(
    db: Session,
    settings: Settings,
    job_id: str,
    start_stage: str | None = None,
    publisher: Callable[[str, dict], None] | None = None,
    stage_overrides: dict[str, Callable[..., None]] | None = None,
) -> Job:
    """Execute ShortsFlow fast pipeline with stage-level error isolation, caching, and progressive clip SSE."""
    job = db.get(Job, job_id)
    if job is None:
        raise ValueError(f"Job {job_id} not found")

    overrides = stage_overrides or {}
    start_idx = STAGES.index(start_stage) if (start_stage in STAGES) else 0
    transcript_state: dict = {"words": [], "segments": []}

    def _run_ingest() -> None:
        if job.source_type == "url":
            rel_video = f"jobs/{job.id}/source.mp4"
            abs_video = settings.storage_root / rel_video
            if not abs_video.exists():
                def _on_download(pct: float, total: str) -> None:
                    # Download is most of INGEST for URL jobs: map it onto 2-14% with a live message.
                    _emit(db, job, "INGEST", "ingest", 2 + int(pct * 0.12),
                          f"Downloading video... {pct:.0f}% of {total}", publisher)

                download_owned_url(job.source_input, abs_video, on_progress=_on_download)
            job.video_path = rel_video
        elif job.source_type == "local_path":
            src = Path(job.source_input)
            if not src.exists():
                raise FileNotFoundError(f"Local file not found: {src}")
            job.video_path = str(src) if src.is_absolute() else job.source_input
        if not job.video_path:
            raise ValueError("Missing source video path.")

        abs_video = settings.resolve_path(job.video_path)
        _emit(db, job, "INGEST", "ingest", 15, "Extracting 16kHz mono audio & hashing source...", publisher)
        info = probe_video(abs_video)
        if not info.has_audio:
            raise ValueError("This video has no audio track, so there is nothing to transcribe or caption.")
        job.duration_sec = info.duration_sec
        job.width = info.width
        job.height = info.height
        job.file_sha256 = compute_file_sha256(abs_video)

        rel_wav = f"jobs/{job.id}/audio_16k.wav"
        extract_audio_16k_mono(abs_video, settings.storage_root / rel_wav)
        job.audio_path = rel_wav
        db.commit()

    def _run_transcribe() -> None:
        if not job.audio_path or not job.file_sha256:
            raise ValueError("Audio/hash missing; run INGEST first.")
        words, segments, cache_hit = transcribe_with_cache(
            db=db,
            file_sha256=job.file_sha256,
            wav_path=settings.storage_root / job.audio_path,
            backend=settings.TRANSCRIBE_BACKEND,
            groq_api_key=settings.GROQ_API_KEY,
            local_model=settings.LOCAL_WHISPER_MODEL,
            language=job.language,
        )
        job.transcript_cached = cache_hit
        transcript_state["words"] = words
        transcript_state["segments"] = segments
        db.commit()

    def _run_moments() -> None:
        if not transcript_state["words"] and job.file_sha256:
            # Reload from cache if retrying from MOMENTS
            words, segments, hit = transcribe_with_cache(
                db=db,
                file_sha256=job.file_sha256,
                wav_path=settings.storage_root / (job.audio_path or ""),
                backend=settings.TRANSCRIBE_BACKEND,
                groq_api_key=settings.GROQ_API_KEY,
                local_model=settings.LOCAL_WHISPER_MODEL,
                language=job.language,
            )
            transcript_state["words"] = words
            transcript_state["segments"] = segments
            job.transcript_cached = hit

        moments = find_moments_parallel(
            words=transcript_state["words"],
            segments=transcript_state["segments"],
            duration_sec=job.duration_sec or 0.0,
            num_clips=job.num_clips,
            clip_length=job.clip_length,
            anthropic_api_key=settings.ANTHROPIC_API_KEY,
            model_name=settings.CLAUDE_MODEL,
        )

        db.execute(delete(Clip).where(Clip.job_id == job.id))
        created_clips: list[Clip] = []
        for m in moments:
            clip_words = [
                w
                for w in transcript_state["words"]
                if float(w["end"]) > m["start_sec"] and float(w["start"]) < m["end_sec"]
            ]
            clip_obj = Clip(
                job_id=job.id,
                rank=m["rank"],
                start_sec=m["start_sec"],
                end_sec=m["end_sec"],
                virality_score=m["virality_score"],
                hook_title=m["hook_title"],
                title=m["title"],
                description=m["description"],
                hashtags=m["hashtags"],
                tags=m.get("tags") or [],
                seo=m.get("seo"),
                reason=m["reason"],
                caption_template=job.caption_template,
                words=clip_words,
                status="RENDERING",
            )
            db.add(clip_obj)
            created_clips.append(clip_obj)

        # Respect AutomationSettings for title/description generation & caption toggles.
        auto_cfg = db.get(AutomationSettings, 1)
        gen_titles = True if auto_cfg is None else bool(auto_cfg.auto_titles)
        gen_desc = True if auto_cfg is None else bool(auto_cfg.auto_descriptions)

        # When Claude key is absent but Groq key is configured, enrich initial titles & descriptions via Groq.
        if settings.GROQ_API_KEY and not settings.ANTHROPIC_API_KEY and created_clips and (gen_titles or gen_desc):
            from concurrent.futures import ThreadPoolExecutor
            from app.services.seo import generate_seo

            def _enrich(clip_item: Clip) -> tuple[Clip, dict | None]:
                text_ = " ".join(str(w.get("word", "")).strip() for w in (clip_item.words or [])).strip()
                if not text_:
                    return clip_item, None
                try:
                    return clip_item, generate_seo(
                        clip_text=text_,
                        video_title=job.title or "",
                        current_title=clip_item.title,
                        reason=clip_item.reason,
                        language=job.language or "en",
                        api_key="",
                        model=settings.CLAUDE_MODEL,
                        groq_api_key=settings.GROQ_API_KEY,
                    )
                except Exception as exc:
                    logger.debug("Initial Groq title/description enrichment skipped (%s)", exc)
                    return clip_item, None

            with ThreadPoolExecutor(max_workers=min(3, len(created_clips))) as pool:
                for clip_item, res in pool.map(_enrich, created_clips):
                    if res:
                        clip_item.seo = res
                        if gen_titles and res.get("titles"):
                            clip_item.title = res["titles"][0][:95]
                        if gen_desc and res.get("description"):
                            clip_item.description = res["description"]
                        if gen_desc and res.get("hashtags"):
                            clip_item.hashtags = res["hashtags"]
                        if gen_desc and res.get("tags"):
                            clip_item.tags = res["tags"]

        db.commit()

    def _run_render() -> None:
        abs_video = settings.resolve_path(job.video_path)
        clips = list(db.scalars(select(Clip).where(Clip.job_id == job.id).order_by(Clip.rank)))
        if not clips:
            return

        brand = load_brand_kit(db)
        auto_cfg = db.get(AutomationSettings, 1)
        render_tasks: list[dict] = []
        subtitle_mode = job.subtitle_mode or "generate"
        if auto_cfg is not None and not auto_cfg.auto_captions:
            subtitle_mode = "original"
        layout = job.reframe_mode or "single"
        for clip in clips:
            mask_band, caption_note = plan_caption_mask(abs_video, clip.start_sec, clip.end_sec, subtitle_mode)
            cam_rect, layout_note = plan_layout(abs_video, clip.start_sec, clip.end_sec, layout)
            clip.render_note = join_notes(layout_note, caption_note)
            crop_filter = build_reframe_filter(
                abs_video, job, clip.start_sec, clip.end_sec,
                reframe_mode=layout, mask_band=mask_band, cam_rect=cam_rect,
            )
            ass_text = build_ass_subtitles(
                words=list(clip.words or []),
                clip_start_sec=clip.start_sec,
                clip_end_sec=clip.end_sec,
                hook_title=clip.hook_title,
                template=clip.caption_template,
                subtitle_mode=subtitle_mode,
                brand=brand,
            )
            rel_mp4 = f"clips/{job.id}/{clip.id}.mp4"
            rel_jpg = f"clips/{job.id}/{clip.id}.jpg"
            render_tasks.append({
                "clip_id": clip.id,
                "rel_mp4": rel_mp4,
                "rel_jpg": rel_jpg,
                "source_video": abs_video,
                "start_sec": clip.start_sec,
                "end_sec": clip.end_sec,
                "crop_filter": crop_filter,
                "ass_content": ass_text,
                "output_mp4": settings.storage_root / rel_mp4,
                "thumb_jpg": settings.storage_root / rel_jpg,
                "work_dir": settings.storage_root / "work" / job.id,
                "subtitle_mode": subtitle_mode,
            })

        task_lookup = {t["clip_id"]: t for t in render_tasks}
        total = len(render_tasks)
        completed_count = 0

        def _on_clip_done(clip_id: str, mp4: Path | None, jpg: Path | None, err: str | None) -> None:
            nonlocal completed_count
            completed_count += 1
            c = db.get(Clip, clip_id)
            if c is not None:
                if err:
                    c.status = "FAILED"
                    c.error_message = err
                else:
                    c.video_path = task_lookup[clip_id]["rel_mp4"]
                    c.thumbnail_path = task_lookup[clip_id]["rel_jpg"] if jpg else None
                    c.status = "READY"
                db.commit()

            pct = 65 + int((completed_count / total) * 34)
            _emit(
                db,
                job,
                "RENDER",
                "render",
                pct,
                f"Rendered clip {completed_count}/{total}...",
                publisher,
                event_type="clip_ready",
                extra={"clip_id": clip_id},
            )

        render_clips_parallel(render_tasks, on_clip_finished=_on_clip_done)

    stage_map: dict[str, tuple[str, int, str, Callable[[], None]]] = {
        "INGEST": ("ingest", 2, "Preparing source video...", lambda: overrides["INGEST"](db, settings, job) if "INGEST" in overrides else _run_ingest()),
        "TRANSCRIBE": ("transcribe", 35, "Transcribing audio (Groq Whisper / local cache)...", lambda: overrides["TRANSCRIBE"](db, settings, job) if "TRANSCRIBE" in overrides else _run_transcribe()),
        "MOMENTS": ("moments", 55, "Picking viral moments with Claude in parallel...", lambda: overrides["MOMENTS"](db, settings, job) if "MOMENTS" in overrides else _run_moments()),
        "RENDER": ("render", 65, "Detecting faces (320px/2s) & rendering clips in parallel...", lambda: overrides["RENDER"](db, settings, job) if "RENDER" in overrides else _run_render()),
    }

    for st in STAGES[start_idx:]:
        slug, pct, msg, fn = stage_map[st]
        try:
            job.error_message = None
            _emit(db, job, st, slug, pct, msg, publisher)
            fn()
        except Exception as exc:
            logger.exception("ShortsFlow failed at stage=%s job=%s", st, job_id)
            job.failed_stage = st
            job.error_message = str(exc)
            _emit(db, job, "FAILED", slug, pct, f"Failed at {st}: {exc}", publisher)
            try:
                from app.services.youtube import record_notification

                record_notification(
                    db,
                    kind="error",
                    title=f"Job Failed at {st}",
                    message=f'"{job.title}": {str(exc)[:300]}',
                    job_id=job.id,
                )
            except Exception:
                pass
            return job

    job.failed_stage = None
    job.error_message = None
    _emit(db, job, "COMPLETED", "completed", 100, "All Shorts rendered and ready!", publisher)
    try:
        from app.services.autopilot import handle_autopilot_post_pipeline

        handle_autopilot_post_pipeline(db, settings, job)
    except Exception as exc:
        logger.debug("Autopilot post-pipeline skipped (%s)", exc)
    return job
