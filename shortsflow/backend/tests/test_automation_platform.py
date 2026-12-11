from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.config import Settings
from app.database import Base, init_db
from app.main import (
    auto_schedule_ready_clips,
    dashboard_summary,
    mark_all_notifications_read,
    reschedule_clip,
)
from app.models import AutomationSettings, Clip, Job, YouTubeToken
from app.pipeline.moments import LENGTH_BOUNDS
from app.schemas import AutoScheduleRequest, RescheduleClipRequest
from app.services.autopilot import handle_autopilot_post_pipeline
from app.services.crypto import decrypt_secret, encrypt_secret
from app.services.youtube import find_next_available_slot, record_notification, upload_short_to_youtube


def _make_db(tmp_path):
    url = f"sqlite:///{(tmp_path / 'test.db').as_posix()}"
    eng = create_engine(url, connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    init_db(eng)
    return sessionmaker(bind=eng), Settings(STORAGE_DIR=str(tmp_path / "storage"), WATCH_DIR=str(tmp_path / "watch"))


def test_credential_encryption_roundtrip_and_legacy_passthrough():
    secret = "super-secret-signing-key"
    raw = '{"token": "ya29.abc", "refresh_token": "1//xyz"}'
    enc = encrypt_secret(raw, secret)
    assert enc.startswith("enc:v1:")
    assert raw not in enc
    assert decrypt_secret(enc, secret) == raw
    # Legacy plaintext JSON must remain readable until re-saved
    assert decrypt_secret(raw, secret) == raw
    with pytest.raises(ValueError):
        decrypt_secret(enc, "wrong-secret")


def test_exact_short_length_presets_supported():
    for preset in ("15s", "30s", "45s", "60s"):
        assert preset in LENGTH_BOUNDS
        lo, hi = LENGTH_BOUNDS[preset]
        assert 5.0 <= lo < hi <= 90.0


def test_multi_slot_scheduler_respects_days_slots_and_avoids_collisions(tmp_path):
    Session, _ = _make_db(tmp_path)
    with Session() as db:
        start = datetime(2099, 1, 5, 6, 0, tzinfo=timezone.utc)  # Monday in 2099
        # Only allow Mondays (0) and Wednesdays (2) with 10:00 and 16:00 slots in UTC
        slot1 = find_next_available_slot(
            db, daily_limit=2, tz_name="UTC", time_slots=["10:00", "16:00"], preferred_days=[0, 2], start_from=start
        )
        assert slot1 == datetime(2099, 1, 5, 10, 0, tzinfo=timezone.utc)

        db.add(Job(id="j1", title="Video", source_type="url"))
        db.add(Clip(id="c1", job_id="j1", start_sec=0, end_sec=30, title="S1", publish_status="SCHEDULED", scheduled_at=slot1))
        db.commit()

        slot2 = find_next_available_slot(
            db, daily_limit=2, tz_name="UTC", time_slots=["10:00", "16:00"], preferred_days=[0, 2], start_from=start
        )
        assert slot2 == datetime(2099, 1, 5, 16, 0, tzinfo=timezone.utc)

        db.add(Clip(id="c2", job_id="j1", start_sec=30, end_sec=60, title="S2", publish_status="SCHEDULED", scheduled_at=slot2))
        db.commit()

        # Tuesday (weekday 1) is skipped -> moves to Wednesday Jan 7 at 10:00
        slot3 = find_next_available_slot(
            db, daily_limit=2, tz_name="UTC", time_slots=["10:00", "16:00"], preferred_days=[0, 2], start_from=start
        )
        assert slot3 == datetime(2099, 1, 7, 10, 0, tzinfo=timezone.utc)


def test_duplicate_youtube_upload_prevented(tmp_path):
    Session, settings = _make_db(tmp_path)
    with Session() as db:
        db.add(Job(id="j1", title="Video", source_type="upload"))
        c = Clip(
            id="c1",
            job_id="j1",
            start_sec=0,
            end_sec=15,
            title="Done",
            youtube_video_id="yt_already_123",
            publish_status="PUBLISHED",
        )
        db.add(c)
        db.commit()
        with pytest.raises(ValueError, match="already uploaded"):
            upload_short_to_youtube(db, settings, c)


def test_full_automation_post_pipeline_and_dashboard_summary(tmp_path):
    Session, settings = _make_db(tmp_path)
    with Session() as db:
        db.add(
            AutomationSettings(
                id=1,
                daily_post_limit=3,
                review_first=True,
                auto_schedule=True,
                auto_upload=False,
                daily_time_slots=["10:00", "16:00", "20:00"],
                preferred_days=[0, 1, 2, 3, 4, 5, 6],
                timezone="UTC",
            )
        )
        job = Job(id="j1", title="Auto URL", source_type="url", auto_publish=True, status="COMPLETED")
        db.add(job)
        db.add_all([
            Clip(id="c1", job_id="j1", rank=1, start_sec=0, end_sec=30, title="Clip 1", status="READY", video_path="clips/j1/c1.mp4"),
            Clip(id="c2", job_id="j1", rank=2, start_sec=35, end_sec=65, title="Clip 2", status="READY", video_path="clips/j1/c2.mp4"),
        ])
        db.commit()

        queued = handle_autopilot_post_pipeline(db, settings, job)
        assert queued == 2

        c1 = db.get(Clip, "c1")
        c2 = db.get(Clip, "c2")
        assert c1.publish_status == "SCHEDULED" and c2.publish_status == "SCHEDULED"
        # Respects review_first rule even on auto_publish: keeps privacy private until reviewed/published.
        assert c1.privacy_status == "private"
        assert c1.scheduled_at != c2.scheduled_at

        new_time = datetime.now(timezone.utc) + timedelta(days=5)
        res = reschedule_clip("c1", RescheduleClipRequest(scheduled_at=new_time, privacy_status="unlisted"), db=db, settings=settings)
        assert res.privacy_status == "unlisted"

        summary = dashboard_summary(db=db, settings=settings)
        assert summary.stats["total_jobs"] == 1
        assert summary.stats["scheduled_clips"] == 2
        assert summary.stats["unread_notifications"] >= 1

        mark_all_notifications_read(db=db)
        summary_after = dashboard_summary(db=db, settings=settings)
        assert summary_after.stats["unread_notifications"] == 0


def test_batch_auto_schedule_ready_clips(tmp_path):
    Session, settings = _make_db(tmp_path)
    with Session() as db:
        db.add(AutomationSettings(id=1, daily_post_limit=2, timezone="UTC", daily_time_slots=["09:00", "18:00"]))
        db.add(Job(id="j1", title="Batch", source_type="upload"))
        db.add(Clip(id="c1", job_id="j1", rank=1, start_sec=0, end_sec=20, title="One", status="READY", video_path="clips/j1/c1.mp4"))
        db.commit()

        out = auto_schedule_ready_clips(AutoScheduleRequest(privacy_status="unlisted"), db=db, settings=settings)
        assert len(out) == 1
        assert out[0].publish_status == "SCHEDULED"
        assert out[0].privacy_status == "unlisted"
