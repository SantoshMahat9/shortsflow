from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import init_db
from app.models import Project, TranscriptChunk
from app.services.search import index_project_transcript_chunks, semantic_search_moments


def test_semantic_search_moments_ranks_matching_topic_and_snaps():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    init_db(engine)
    Session = sessionmaker(bind=engine)

    with Session() as db:
        proj = Project(id="p-search", title="Founder Interview", source_type="upload")
        db.add(proj)
        db.add_all([
            TranscriptChunk(
                project_id="p-search",
                chunk_index=0,
                start_sec=0.0,
                end_sec=16.0,
                speaker="SPEAKER_00",
                text="We started building video tools in a tiny garage last winter.",
                words=[
                    {"word": "We", "start": 0.0, "end": 0.4},
                    {"word": "started", "start": 0.5, "end": 1.0},
                    {"word": "building", "start": 1.1, "end": 1.8},
                    {"word": "in", "start": 1.9, "end": 2.2},
                    {"word": "winter.", "start": 2.3, "end": 16.0},
                ],
            ),
            TranscriptChunk(
                project_id="p-search",
                chunk_index=1,
                start_sec=18.0,
                end_sec=36.0,
                speaker="SPEAKER_01",
                text="Let us talk about SaaS pricing strategy, enterprise tiers, and annual discounts.",
                words=[
                    {"word": "Let", "start": 18.0, "end": 18.3},
                    {"word": "us", "start": 18.4, "end": 18.6},
                    {"word": "talk", "start": 18.7, "end": 19.0},
                    {"word": "about", "start": 19.1, "end": 19.5},
                    {"word": "pricing", "start": 19.6, "end": 20.4},
                    {"word": "tiers.", "start": 20.5, "end": 36.0},
                ],
            ),
        ])
        db.commit()

        count = index_project_transcript_chunks(db, "p-search")
        assert count == 2

        hits = semantic_search_moments(db, "p-search", query="Where do they discuss pricing strategy?", top_k=2)
        assert len(hits) >= 1
        assert "pricing" in hits[0]["text"].lower()
        assert hits[0]["start_sec"] == 18.0
        assert hits[0]["end_sec"] == 36.0
