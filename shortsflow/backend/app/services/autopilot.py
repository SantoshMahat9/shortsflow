from collections.abc import Callable
import logging
from pathlib import Path
import time

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings
from app.models import AutopilotRun, Clip, Job
from app.services.youtube import find_next_available_slot, get_or_create_settings

logger = logging.getLogger(__name__)
WATCH_EXTS = {".mp4", ".mov", ".webm"}
# A file modified this recently may still be copying/downloading into the watch folder.
SETTLE_SECONDS = 20.0


def scan_watch_folder(
    db: Session,
    settings: Settings,
    dispatch_fn: Callable[[str], None],
) -> list[Job]:
    """
    Scan the configured watched folder for new MP4/MOV/WEBM files and start ShortsFlow jobs.
    Skips files already tracked in AutopilotRun.
    """
    auto_cfg = get_or_create_settings(db, settings)
    watch_path = Path(auto_cfg.watch_dir or settings.WATCH_DIR)
    watch_path.mkdir(parents=True, exist_ok=True)

    existing_paths = set(db.scalars(select(AutopilotRun.file_path)))
    created_jobs: list[Job] = []

    for entry in sorted(watch_path.iterdir()):
        if not entry.is_file() or entry.suffix.lower() not in WATCH_EXTS:
            continue
        abs_str = str(entry.resolve())
        if abs_str in existing_paths:
            continue
        try:
            stat = entry.stat()
        except OSError:
            continue
        if stat.st_size == 0 or (time.time() - stat.st_mtime) < SETTLE_SECONDS:
            continue  # picked up on a later scan once the copy has finished

        job = Job(
            title=entry.stem,
            source_type="autopilot",
            source_input=abs_str,
            video_path=abs_str,
            num_clips=auto_cfg.default_num_clips,
            clip_length=auto_cfg.default_clip_length,
            caption_template=auto_cfg.default_caption_template,
            language=auto_cfg.default_language,
            status="PENDING",
            stage="queued",
            progress_pct=0,
            message="Autopilot detected new upload in watched folder...",
            is_autopilot=True,
        )
        db.add(job)
        db.commit()
        db.refresh(job)

        db.add(
            AutopilotRun(
                filename=entry.name,
                file_path=abs_str,
                job_id=job.id,
                status="QUEUED",
            )
        )
        db.commit()

        dispatch_fn(job.id)
        created_jobs.append(job)

    return created_jobs


def handle_autopilot_post_pipeline(db: Session, settings: Settings, job: Job) -> int:
    """
    When an Autopilot job completes:
    - If review_first=True: keep clips in READY status waiting for user approval.
    - If review_first=False: auto-approve READY clips and queue them into daily schedule slots.
    Returns number of auto-queued clips.
    """
    if not job.is_autopilot:
        return 0

    auto_cfg = get_or_create_settings(db, settings)
    run_row = db.scalar(select(AutopilotRun).where(AutopilotRun.job_id == job.id))

    if auto_cfg.review_first:
        if run_row:
            run_row.status = "AWAITING_REVIEW"
            db.commit()
        return 0

    queued = 0
    clips = list(db.scalars(select(Clip).where(Clip.job_id == job.id, Clip.status == "READY").order_by(Clip.rank)))
    for clip in clips:
        slot = find_next_available_slot(
            db,
            daily_limit=auto_cfg.daily_post_limit,
            preferred_hour=auto_cfg.default_publish_hour,
            tz_name=auto_cfg.timezone,
        )
        clip.approved = True
        clip.status = "APPROVED"
        clip.scheduled_at = slot
        clip.publish_status = "SCHEDULED"
        queued += 1
    if run_row:
        run_row.status = "AUTO_QUEUED"
    db.commit()
    return queued
