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
    When an Autopilot or Full-Automation URL job completes:
    - Records a notification for the user.
    - If review_first=True (and passive watched-folder autopilot): keeps clips in READY status for approval.
    - Otherwise (or when job.auto_publish=True): auto-approves READY clips, schedules them into non-colliding
      multi-slot calendar times (respecting daily_post_limit, preferred_days, daily_time_slots, timezone),
      and triggers background YouTube upload when auto_upload is enabled & YouTube is connected.
    Returns number of auto-queued clips.
    """
    from app.services.youtube import publish_due_clips, record_notification

    if not job.is_autopilot and not job.auto_publish:
        record_notification(
            db,
            kind="success",
            title="Shorts Generation Completed",
            message=f'"{job.title}" finished with ready 9:16 Shorts.',
            job_id=job.id,
        )
        return 0

    auto_cfg = get_or_create_settings(db, settings)
    run_row = db.scalar(select(AutopilotRun).where(AutopilotRun.job_id == job.id))

    if auto_cfg.review_first and not job.auto_publish:
        if run_row:
            run_row.status = "AWAITING_REVIEW"
            db.commit()
        record_notification(
            db,
            kind="info",
            title="Autopilot Ready for Review",
            message=f'"{job.title}" generated clips awaiting your approval before scheduling.',
            job_id=job.id,
        )
        return 0

    clips = list(db.scalars(select(Clip).where(Clip.job_id == job.id, Clip.status == "READY").order_by(Clip.rank)))
    privacy = job.privacy_status or auto_cfg.default_privacy or "public"
    if auto_cfg.review_first and job.auto_publish:
        # Respect configured safety rule: never publish publicly without review; hold as private/scheduled.
        privacy = "private"

    queued = 0
    if auto_cfg.auto_schedule or job.auto_publish:
        for clip in clips:
            slot = find_next_available_slot(
                db,
                daily_limit=auto_cfg.daily_post_limit,
                preferred_hour=auto_cfg.default_publish_hour,
                tz_name=auto_cfg.timezone,
                time_slots=list(auto_cfg.daily_time_slots or []),
                preferred_days=list(auto_cfg.preferred_days or []),
            )
            clip.approved = True
            clip.status = "APPROVED"
            clip.scheduled_at = slot
            clip.privacy_status = privacy
            clip.publish_status = "SCHEDULED"
            queued += 1
        db.commit()

    if run_row:
        run_row.status = "AUTO_QUEUED"
        db.commit()

    if queued > 0:
        record_notification(
            db,
            kind="success",
            title="Shorts Auto-Scheduled",
            message=f'Queued {queued} Short(s) from "{job.title}" across your configured schedule slots.',
            job_id=job.id,
        )

    if auto_cfg.auto_upload or job.auto_publish:
        try:
            publish_due_clips(db, settings)
        except Exception as exc:
            logger.debug("Immediate auto-upload pass skipped (%s)", exc)

    return queued
