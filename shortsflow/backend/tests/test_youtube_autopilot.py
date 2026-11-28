from datetime import datetime, timezone
import os
import time

from fastapi import HTTPException
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import Settings
from app.database import init_db
from app.main import schedule_or_publish_clip, update_automation_settings
from app.models import Clip, Job
from app.schemas import AutomationSettingsUpdate, ScheduleClipRequest
from app.services.autopilot import handle_autopilot_post_pipeline, scan_watch_folder
from app.services.youtube import find_next_available_slot


def _session(tmp_path):
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    init_db(engine)
    Session = sessionmaker(bind=engine)
    settings = Settings(
        DATABASE_URL="sqlite:///:memory:",
        STORAGE_DIR=str(tmp_path),
        WATCH_DIR=str(tmp_path / "watch"),
    )
    return Session, settings


def test_daily_posting_limit_enforced_in_schedule(tmp_path):
    Session, settings = _session(tmp_path)
    with Session() as db:
        update_automation_settings(AutomationSettingsUpdate(daily_post_limit=1), db=db, settings=settings)
        job = Job(id="j1", title="Video", source_type="upload")
        c1 = Clip(id="c1", job_id="j1", rank=1, start_sec=0.0, end_sec=30.0, title="Clip 1", status="READY")
        c2 = Clip(id="c2", job_id="j1", rank=2, start_sec=35.0, end_sec=65.0, title="Clip 2", status="READY")
        db.add_all([job, c1, c2])
        db.commit()

        target_dt = datetime(2026, 12, 1, 15, 0, tzinfo=timezone.utc)
        res1 = schedule_or_publish_clip("c1", ScheduleClipRequest(mode="schedule", scheduled_at=target_dt), db=db, settings=settings)
        assert res1.publish_status == "SCHEDULED"

        with pytest.raises(HTTPException) as exc:
            schedule_or_publish_clip("c2", ScheduleClipRequest(mode="schedule", scheduled_at=target_dt), db=db, settings=settings)
        assert exc.value.status_code == 400
        assert "Daily posting limit" in exc.value.detail

        # find_next_available_slot should jump to Dec 2
        next_slot = find_next_available_slot(db, daily_limit=1, start_from=target_dt)
        assert next_slot.date().isoformat() == "2026-12-02"


def test_autopilot_watch_folder_and_review_first_toggle(tmp_path):
    Session, settings = _session(tmp_path)
    watch = tmp_path / "watch"
    watch.mkdir(parents=True, exist_ok=True)
    sample = watch / "creator_raw.mp4"
    sample.write_bytes(b"fake-video-bytes")

    dispatched: list[str] = []
    with Session() as db:
        update_automation_settings(
            AutomationSettingsUpdate(autopilot_enabled=True, review_first=False, daily_post_limit=2, watch_dir=str(watch)),
            db=db,
            settings=settings,
        )
        # A file that was just written may still be copying: it is left for a later scan.
        assert scan_watch_folder(db, settings, lambda jid: dispatched.append(jid)) == []
        old = time.time() - 120
        os.utime(sample, (old, old))

        jobs = scan_watch_folder(db, settings, lambda jid: dispatched.append(jid))
        assert len(jobs) == 1
        assert len(dispatched) == 1

        # Second scan skips already-ingested file
        jobs_again = scan_watch_folder(db, settings, lambda jid: dispatched.append(jid))
        assert len(jobs_again) == 0

        # Simulate completed clips -> review_first=False auto-approves & schedules
        job = db.get(Job, jobs[0].id)
        db.add(Clip(id="auto-c1", job_id=job.id, rank=1, start_sec=0, end_sec=30, title="Auto Short", status="READY"))
        db.commit()

        queued = handle_autopilot_post_pipeline(db, settings, job)
        assert queued == 1
        c = db.get(Clip, "auto-c1")
        assert c.approved is True
        assert c.publish_status == "SCHEDULED"
        assert c.scheduled_at is not None


def test_daily_limit_and_slots_use_creator_time_zone(tmp_path):
    from app.services.youtube import count_posts_on_date

    Session, settings = _session(tmp_path)
    tz = "Asia/Kathmandu"  # UTC+5:45
    with Session() as db:
        db.add_all([
            Job(id="jz", title="V", source_type="upload"),
            # 20:00 UTC on Dec 1 is 01:45 on Dec 2 in Kathmandu.
            Clip(id="z1", job_id="jz", start_sec=0, end_sec=30, title="Z", status="APPROVED",
                 publish_status="SCHEDULED", scheduled_at=datetime(2026, 12, 1, 20, 0, tzinfo=timezone.utc)),
        ])
        db.commit()
        from datetime import date

        assert count_posts_on_date(db, date(2026, 12, 1), tz_name="UTC") == 1
        assert count_posts_on_date(db, date(2026, 12, 1), tz_name=tz) == 0
        assert count_posts_on_date(db, date(2026, 12, 2), tz_name=tz) == 1

        # Dec 2 (local) is full at limit 1, so the next 15:00 local slot is Dec 3 15:00 = 09:15 UTC.
        slot = find_next_available_slot(
            db, daily_limit=1, preferred_hour=15, tz_name=tz,
            start_from=datetime(2026, 12, 1, 20, 30, tzinfo=timezone.utc),
        )
        assert slot == datetime(2026, 12, 3, 9, 15, tzinfo=timezone.utc)


def test_settings_reject_unknown_time_zone():
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        AutomationSettingsUpdate(timezone="Mars/Olympus")
    assert AutomationSettingsUpdate(timezone="Asia/Kathmandu").timezone == "Asia/Kathmandu"
