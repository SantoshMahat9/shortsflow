from unittest.mock import patch

from fastapi import HTTPException
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import Settings
from app.database import init_db
from app.main import (
    complete_chunked_upload,
    create_youtube_project,
    health,
    search_project_moments,
)
from app.models import TranscriptChunk
from app.schemas import SemanticSearchRequest, UploadCompleteRequest, YouTubeProjectCreate
from app.services.ingest import save_upload_chunk
from app.storage import LocalStorageAdapter


def _build_session(tmp_path):
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    init_db(engine)
    TestingSession = sessionmaker(bind=engine)
    settings = Settings(
        DATABASE_URL="sqlite:///:memory:",
        STORAGE_DIR=str(tmp_path),
        LOCAL_BACKGROUND_DISPATCH=False,
    )
    return TestingSession, settings


def test_health_route():
    assert health() == {"status": "ok", "service": "clipforge-api"}


def test_youtube_requires_rights_confirmation(tmp_path):
    TestingSession, _ = _build_session(tmp_path)
    with TestingSession() as db:
        with pytest.raises(HTTPException) as exc:
            create_youtube_project(
                YouTubeProjectCreate(
                    youtube_url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                    rights_confirmed=False,
                ),
                db=db,
            )
        assert exc.value.status_code == 400


def test_chunked_upload_and_semantic_search_endpoints(tmp_path):
    TestingSession, settings = _build_session(tmp_path)
    with TestingSession() as db:
        with patch("app.main._dispatch_pipeline") as mock_dispatch:
            storage = LocalStorageAdapter(tmp_path)
            save_upload_chunk(storage, upload_id="u-123", chunk_index=0, payload=b"fake-mp4-bytes")

            proj = complete_chunked_upload(
                UploadCompleteRequest(
                    upload_id="u-123",
                    filename="demo.mp4",
                    total_chunks=1,
                    title="Demo Podcast",
                ),
                db=db,
                settings=settings,
            )
            mock_dispatch.assert_called_once_with(proj.id)

        db.add(
            TranscriptChunk(
                project_id=proj.id,
                chunk_index=0,
                start_sec=10.0,
                end_sec=28.0,
                speaker="SPEAKER_00",
                text="Our biggest growth lever was switching to annual pricing plans.",
                words=[
                    {"word": "Our", "start": 10.0, "end": 10.3},
                    {"word": "biggest", "start": 10.4, "end": 10.9},
                    {"word": "growth", "start": 11.0, "end": 11.5},
                    {"word": "lever", "start": 11.6, "end": 12.1},
                    {"word": "was", "start": 12.2, "end": 12.5},
                    {"word": "pricing", "start": 12.6, "end": 13.4},
                    {"word": "plans.", "start": 13.5, "end": 28.0},
                ],
            )
        )
        db.commit()

        search_res = search_project_moments(
            project_id=proj.id,
            payload=SemanticSearchRequest(query="pricing plans", top_k=2, create_clip=False),
            db=db,
            settings=settings,
        )
        assert len(search_res.hits) == 1
        assert "pricing" in search_res.hits[0].text.lower()
