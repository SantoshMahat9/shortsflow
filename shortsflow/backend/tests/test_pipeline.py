from unittest.mock import patch

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.config import Settings
from app.database import init_db
from app.models import Job
from app.pipeline.orchestrator import run_job_pipeline
from app.pipeline.transcribe import transcribe_with_cache


def test_transcript_cache_skips_whisper_on_rerun(tmp_path):
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    init_db(engine)
    Session = sessionmaker(bind=engine)
    wav = tmp_path / "dummy.wav"
    wav.write_bytes(b"RIFF0000WAVE")

    with Session() as db:
        with patch("app.pipeline.transcribe.transcribe_via_groq") as mock_groq:
            mock_groq.return_value = (
                [{"word": "Hello", "start": 0.0, "end": 0.5}],
                [{"start": 0.0, "end": 0.5, "text": "Hello"}],
            )
            w1, s1, hit1 = transcribe_with_cache(
                db=db,
                file_sha256="abc123",
                wav_path=wav,
                backend="groq",
                groq_api_key="gsk-test",
                language="en",
            )
            assert hit1 is False
            assert len(w1) == 1
            assert mock_groq.call_count == 1

            # Second run with same sha256 must hit cache and NOT call Groq
            w2, s2, hit2 = transcribe_with_cache(
                db=db,
                file_sha256="abc123",
                wav_path=wav,
                backend="groq",
                groq_api_key="gsk-test",
                language="en",
            )
            assert hit2 is True
            assert w2 == w1
            assert mock_groq.call_count == 1


def test_pipeline_failure_and_retry_from_failed_stage(tmp_path):
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    init_db(engine)
    Session = sessionmaker(bind=engine)
    settings = Settings(DATABASE_URL="sqlite:///:memory:", STORAGE_DIR=str(tmp_path))

    calls: list[str] = []

    with Session() as db:
        job = Job(id="j1", title="Sample", source_type="local_path", source_input="x.mp4")
        db.add(job)
        db.commit()

        def ok_ingest(d, s, j):
            calls.append("INGEST")

        def ok_transcribe(d, s, j):
            calls.append("TRANSCRIBE")

        def fail_moments(d, s, j):
            calls.append("MOMENTS_FAIL")
            raise RuntimeError("Claude timeout")

        def ok_moments(d, s, j):
            calls.append("MOMENTS_OK")

        def ok_render(d, s, j):
            calls.append("RENDER")

        failed = run_job_pipeline(
            db, settings, "j1",
            stage_overrides={"INGEST": ok_ingest, "TRANSCRIBE": ok_transcribe, "MOMENTS": fail_moments},
        )
        assert failed.status == "FAILED"
        assert failed.failed_stage == "MOMENTS"

        calls.clear()
        done = run_job_pipeline(
            db, settings, "j1", start_stage=failed.failed_stage,
            stage_overrides={"INGEST": ok_ingest, "TRANSCRIBE": ok_transcribe, "MOMENTS": ok_moments, "RENDER": ok_render},
        )
        assert done.status == "COMPLETED"
        assert calls == ["MOMENTS_OK", "RENDER"]
