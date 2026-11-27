import json
import logging

from celery import Celery
import redis

from app.config import get_settings
from app.database import SessionLocal
from app.pipeline.orchestrator import run_job_pipeline
from app.services.autopilot import scan_watch_folder

logger = logging.getLogger(__name__)
_settings = get_settings()

celery_app = Celery(
    "shortsflow",
    broker=_settings.REDIS_URL,
    backend=_settings.REDIS_URL,
)
celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    beat_schedule={
        "autopilot-folder-scan": {
            "task": "shortsflow.autopilot_tick",
            "schedule": 20.0,
        },
        "publish-due-clips": {
            "task": "shortsflow.publish_due",
            "schedule": 60.0,
        },
    },
)


def publish_job_event(redis_url: str, job_id: str, payload: dict) -> None:
    try:
        client = redis.Redis.from_url(redis_url, decode_responses=True, socket_connect_timeout=1.0, socket_timeout=1.0)
        client.publish(f"shortsflow:job:{job_id}", json.dumps(payload))
        client.close()
    except Exception:
        pass


@celery_app.task(name="shortsflow.run_job")
def run_job_task(job_id: str, start_stage: str | None = None) -> dict:
    settings = get_settings()
    db = SessionLocal()
    try:
        def _pub(jid: str, payload: dict) -> None:
            publish_job_event(settings.REDIS_URL, jid, payload)

        job = run_job_pipeline(db=db, settings=settings, job_id=job_id, start_stage=start_stage, publisher=_pub)
        return {"job_id": job.id, "status": job.status}
    finally:
        db.close()


@celery_app.task(name="shortsflow.autopilot_tick")
def autopilot_tick_task() -> dict:
    settings = get_settings()
    db = SessionLocal()
    try:
        from app.services.youtube import get_or_create_settings

        cfg = get_or_create_settings(db, settings)
        if not cfg.autopilot_enabled:
            return {"scanned": 0, "enabled": False}
        jobs = scan_watch_folder(db, settings, lambda jid: run_job_task.delay(jid))
        return {"scanned": len(jobs), "enabled": True}
    finally:
        db.close()


@celery_app.task(name="shortsflow.publish_due")
def publish_due_task() -> dict:
    from app.services.youtube import publish_due_clips

    db = SessionLocal()
    try:
        return {"uploaded": publish_due_clips(db, get_settings())}
    finally:
        db.close()
