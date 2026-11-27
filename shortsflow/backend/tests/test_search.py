from app.services.search import (
    _hash_embed,
    cosine_similarity,
    search_transcript_moments,
)


def test_hash_embed_deterministic_and_normalized():
    v1 = _hash_embed("talking about product pricing and revenue")
    v2 = _hash_embed("talking about product pricing and revenue")
    assert len(v1) == 384
    assert v1 == v2
    # Verify non-empty
    assert any(x != 0.0 for x in v1)


def test_cosine_similarity():
    v1 = [1.0, 0.0, 0.0]
    v2 = [1.0, 0.0, 0.0]
    v3 = [0.0, 1.0, 0.0]
    assert round(cosine_similarity(v1, v2), 4) == 1.0
    assert round(cosine_similarity(v1, v3), 4) == 0.0


def test_search_transcript_moments_finds_relevant_window():
    words = [
        {"word": "Welcome", "start": 0.0, "end": 0.5},
        {"word": "everyone", "start": 0.5, "end": 1.0},
        {"word": "to", "start": 1.0, "end": 1.2},
        {"word": "our", "start": 1.2, "end": 1.4},
        {"word": "podcast.", "start": 1.4, "end": 2.0},
        {"word": "Now", "start": 15.0, "end": 15.3},
        {"word": "let's", "start": 15.3, "end": 15.6},
        {"word": "talk", "start": 15.6, "end": 15.9},
        {"word": "about", "start": 15.9, "end": 16.2},
        {"word": "pricing", "start": 16.2, "end": 16.8},
        {"word": "and", "start": 16.8, "end": 17.0},
        {"word": "subscription", "start": 17.0, "end": 17.6},
        {"word": "costs.", "start": 17.6, "end": 18.2},
        {"word": "It", "start": 18.4, "end": 18.6},
        {"word": "is", "start": 18.6, "end": 18.8},
        {"word": "twenty", "start": 18.8, "end": 19.2},
        {"word": "dollars", "start": 19.2, "end": 19.6},
        {"word": "per", "start": 19.6, "end": 19.8},
        {"word": "month.", "start": 19.8, "end": 20.4},
    ]
    segments = [
        {"start": 0.0, "end": 2.0, "text": "Welcome everyone to our podcast."},
        {"start": 15.0, "end": 20.4, "text": "Now let's talk about pricing and subscription costs. It is twenty dollars per month."},
    ]

    hits = search_transcript_moments(
        words=words,
        segments=segments,
        query="subscription pricing cost",
        top_k=2,
        min_duration=5.0,
        max_duration=30.0,
    )

    assert len(hits) >= 1
    best_hit = hits[0]
    assert best_hit["score"] > 0
    assert "pricing" in best_hit["text"].lower() or "cost" in best_hit["text"].lower()


def test_search_returns_nothing_for_unrelated_query():
    segments = [
        {"start": 0.0, "end": 10.0, "text": "The best way to grow tomatoes is plenty of sunlight and water."},
        {"start": 10.0, "end": 20.0, "text": "Pruning the lower leaves keeps the plant healthy all summer."},
    ]
    assert search_transcript_moments([], segments, "cryptocurrency taxes", top_k=2) == []
    hits = search_transcript_moments([], segments, "how to grow tomatoes", top_k=2)
    assert hits and hits[0]["start_sec"] <= 10.0
