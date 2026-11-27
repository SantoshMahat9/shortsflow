import hashlib
import logging
import math
import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import TranscriptChunk
from app.services.viral_finder import snap_to_sentence_pauses

logger = logging.getLogger(__name__)

_EMBEDDER = None


def _hash_embed(text: str, dim: int = 384) -> list[float]:
    """
    Deterministic L2-normalized dense n-gram embedding fallback when transformer weights
    are unavailable offline or during fast unit testing.
    """
    vec = [0.0] * dim
    tokens = re.findall(r"[a-z0-9']+", text.lower())
    if not tokens:
        return vec

    features = list(tokens)
    for i in range(len(tokens) - 1):
        features.append(f"{tokens[i]}_{tokens[i + 1]}")
    for tok in tokens:
        if len(tok) >= 4:
            for j in range(len(tok) - 2):
                features.append(tok[j : j + 3])

    for feat in features:
        digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
        idx = int.from_bytes(digest[:4], "little") % dim
        sign = 1.0 if (digest[4] & 1) == 0 else -1.0
        weight = 1.5 if "_" in feat else 1.0
        vec[idx] += sign * weight

    norm = math.sqrt(sum(v * v for v in vec))
    if norm > 0:
        vec = [round(v / norm, 6) for v in vec]
    return vec


def embed_texts(texts: list[str], model_name: str | None = None, dim: int = 384) -> list[list[float]]:
    """Generate 384-d embeddings using sentence-transformers with deterministic hashing fallback."""
    global _EMBEDDER
    if not texts:
        return []

    cfg = get_settings()
    target_model = model_name or cfg.EMBEDDING_MODEL

    if _EMBEDDER is None:
        try:
            from sentence_transformers import SentenceTransformer

            _EMBEDDER = SentenceTransformer(target_model, local_files_only=True)
        except Exception:
            _EMBEDDER = False

    if _EMBEDDER:
        try:
            vectors = _EMBEDDER.encode(texts, normalize_embeddings=True)
            return [[float(x) for x in v[:dim]] for v in vectors]
        except Exception as exc:
            logger.warning("SentenceTransformer encoding failed (%s); using hash embedding.", exc)

    return [_hash_embed(t, dim=dim) for t in texts]


def cosine_similarity(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0 or nb == 0:
        return 0.0
    return dot / (na * nb)


def index_project_transcript_chunks(db: Session, project_id: str) -> int:
    """Compute and persist pgvector embeddings for all TranscriptChunk rows of a project."""
    chunks = list(
        db.scalars(
            select(TranscriptChunk)
            .where(TranscriptChunk.project_id == project_id)
            .order_by(TranscriptChunk.chunk_index)
        )
    )
    if not chunks:
        return 0

    embeddings = embed_texts([c.text for c in chunks])
    for chunk, vec in zip(chunks, embeddings):
        chunk.embedding = vec
    db.commit()
    return len(chunks)


def semantic_search_moments(
    db: Session,
    project_id: str,
    query: str,
    top_k: int = 3,
    min_clip_sec: float = 15.0,
    max_clip_sec: float = 60.0,
) -> list[dict]:
    """
    Search project transcript chunks via pgvector cosine distance (or Python fallback on SQLite),
    merge nearby matching chunks, and snap boundaries strictly to sentence pauses.
    """
    query_vec = embed_texts([query])[0]
    all_chunks = list(
        db.scalars(
            select(TranscriptChunk)
            .where(TranscriptChunk.project_id == project_id)
            .order_by(TranscriptChunk.chunk_index)
        )
    )
    if not all_chunks:
        return []

    dialect_name = db.bind.dialect.name if db.bind is not None else "sqlite"
    scored_chunks: list[tuple[TranscriptChunk, float]] = []

    if dialect_name == "postgresql":
        dist_expr = TranscriptChunk.embedding.cosine_distance(query_vec)
        rows = db.execute(
            select(TranscriptChunk, (1.0 - dist_expr).label("similarity"))
            .where(TranscriptChunk.project_id == project_id, TranscriptChunk.embedding.is_not(None))
            .order_by(dist_expr)
            .limit(max(top_k * 2, 6))
        ).all()
        scored_chunks = [(row[0], float(row[1])) for row in rows]
    else:
        for chunk in all_chunks:
            emb = chunk.embedding or embed_texts([chunk.text])[0]
            sim = cosine_similarity(query_vec, emb)
            scored_chunks.append((chunk, sim))
        scored_chunks.sort(key=lambda item: item[1], reverse=True)
        scored_chunks = scored_chunks[: max(top_k * 2, 6)]

    # Flatten all words for strict pause snapping
    all_words: list[dict] = []
    for chunk in all_chunks:
        all_words.extend(chunk.words or [])

    hits: list[dict] = []
    for chunk, sim in scored_chunks:
        raw_start = float(chunk.start_sec)
        raw_end = float(chunk.end_sec)
        # Expand window gently around matching chunk if shorter than min_clip_sec
        if (raw_end - raw_start) < min_clip_sec:
            pad = (min_clip_sec - (raw_end - raw_start)) / 2.0 + 3.0
            raw_start = max(0.0, raw_start - pad)
            raw_end = raw_end + pad

        snapped_s, snapped_e = snap_to_sentence_pauses(
            start_sec=raw_start,
            end_sec=raw_end,
            words=all_words,
            min_duration=min_clip_sec,
            max_duration=max_clip_sec,
        )

        # Avoid duplicate overlapping search hits
        if any(min(snapped_e, h["end_sec"]) - max(snapped_s, h["start_sec"]) > 5.0 for h in hits):
            continue

        excerpt_chunks = [
            c.text for c in all_chunks if c.end_sec >= snapped_s and c.start_sec <= snapped_e
        ]
        hits.append({
            "start_sec": snapped_s,
            "end_sec": snapped_e,
            "score": round(max(0.0, min(1.0, sim)), 4),
            "speaker": chunk.speaker,
            "text": " ".join(excerpt_chunks) or chunk.text,
        })
        if len(hits) >= top_k:
            break

    return hits
