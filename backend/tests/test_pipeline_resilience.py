from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.config import Settings
from app.database import init_db
from app.models import Project
from app.storage import LocalStorageAdapter
from app.workers.tasks import execute_project_pipeline


def test_pipeline_failure_records_stage_and_retries_from_failed_stage(tmp_path):
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    init_db(engine)
    Session = sessionmaker(bind=engine)
    storage = LocalStorageAdapter(tmp_path)
    settings = Settings(DATABASE_URL="sqlite:///:memory:", STORAGE_DIR=str(tmp_path))

    call_log: list[str] = []

    def ok_ingest(db, stor, proj):
        call_log.append("INGESTING")

    def ok_transcribe(db, stor, cfg, proj):
        call_log.append("TRANSCRIBING")

    def failing_viral(db, stor, cfg, proj):
        call_log.append("FINDING_VIRAL_FAIL")
        raise RuntimeError("Anthropic rate limit")

    def ok_viral(db, stor, cfg, proj):
        call_log.append("FINDING_VIRAL_OK")

    def ok_reframe(db, proj):
        call_log.append("REFRAMING")

    def ok_caption(db, proj):
        call_log.append("CAPTIONING")

    def ok_render(db, stor, cfg, proj):
        call_log.append("RENDERING")

    with Session() as db:
        proj = Project(id="p-retry", title="Retry Test", source_type="upload")
        db.add(proj)
        db.commit()

        failed = execute_project_pipeline(
            db=db,
            storage=storage,
            settings=settings,
            project_id="p-retry",
            stage_overrides={
                "INGESTING": ok_ingest,
                "TRANSCRIBING": ok_transcribe,
                "FINDING_VIRAL": failing_viral,
            },
        )
        assert failed.status == "FAILED"
        assert failed.failed_stage == "FINDING_VIRAL"
        assert "Anthropic rate limit" in (failed.error_message or "")

        # Now retry from failed_stage — INGESTING & TRANSCRIBING must NOT run again
        call_log.clear()
        recovered = execute_project_pipeline(
            db=db,
            storage=storage,
            settings=settings,
            project_id="p-retry",
            start_stage=failed.failed_stage,
            stage_overrides={
                "INGESTING": ok_ingest,
                "TRANSCRIBING": ok_transcribe,
                "FINDING_VIRAL": ok_viral,
                "REFRAMING": ok_reframe,
                "CAPTIONING": ok_caption,
                "RENDERING": ok_render,
            },
        )
        assert recovered.status == "COMPLETED"
        assert recovered.failed_stage is None
        assert recovered.progress_pct == 100
        assert call_log == ["FINDING_VIRAL_OK", "REFRAMING", "CAPTIONING", "RENDERING"]
