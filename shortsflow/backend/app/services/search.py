from dataclasses import dataclass
import hashlib
import logging
import math
import os
import re
import threading
from typing import Any

from app.pipeline.moments import snap_to_sentence_pauses

logger = logging.getLogger(__name__)

_EMBEDDER = None  # None = not tried yet, False = unavailable (offline / not installed)
_EMBEDDER_LOCK = threading.Lock()


@dataclass(frozen=True)
class _Scale:
    """How to read cosine similarity for one embedding backend."""
    min_relevance: float  # below this a hit is noise, not a match
    floor: float          # similarity shown as 0% relevance
    ceiling: float        # similarity shown as 100% relevance


# Hashed keyword vectors: any shared term is a real signal; collisions add noise up to ~0.1.
HASH_SCALE = _Scale(min_relevance=0.12, floor=0.0, ceiling=1.0)
# bge-small-en-v1.5 scores everything 0.3-0.5 and real matches 0.55+ (measured on sample transcripts).
MODEL_SCALE = _Scale(min_relevance=0.52, floor=0.45, ceiling=0.75)
MIN_RELEVANCE = HASH_SCALE.min_relevance

_STOPWORDS = frozenset(
    "a an and are as at be but by do for from have he her his i if in is it its me my of on or our "
    "she so that the their them they this to us was we were what when which who will with you your "
    "about just like really very can could would should there here then than also into out up not no".split()
)


def _hash_embed(text: str, dim: int = 384) -> list[float]:
    """
    Deterministic L2-normalized dense n-gram embedding fallback when transformer weights
    are unavailable offline or during fast unit testing.
    """
    vec = [0.0] * dim
    all_tokens = re.findall(r"[a-z0-9']+", text.lower())
    # Filler words matched almost every transcript chunk and drowned out the real query terms.
    tokens = [t for t in all_tokens if t not in _STOPWORDS] or all_tokens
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


def _get_embedder():
    """Load the fastembed ONNX model once (downloads ~67MB into storage/models on first use)."""
    global _EMBEDDER
    if _EMBEDDER is not None:
        return _EMBEDDER
    with _EMBEDDER_LOCK:
        if _EMBEDDER is not None:
            return _EMBEDDER
        from app.config import get_settings

        cfg = get_settings()
        if cfg.SEARCH_EMBEDDINGS == "hash":
            _EMBEDDER = False
            return _EMBEDDER
        try:
            os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
            from fastembed import TextEmbedding

            cache_dir = cfg.storage_root / "models"
            cache_dir.mkdir(parents=True, exist_ok=True)
            _EMBEDDER = TextEmbedding(cfg.EMBEDDING_MODEL, cache_dir=str(cache_dir))
            logger.info("Semantic search model ready: %s", cfg.EMBEDDING_MODEL)
        except Exception as exc:
            logger.warning("Semantic search model unavailable (%s); using keyword hashing.", exc)
            _EMBEDDER = False
    return _EMBEDDER


def warm_up_embedder() -> None:
    """Load (and if needed download) the model in the background so the first search is fast."""
    threading.Thread(target=_get_embedder, daemon=True).start()


def embed_query_and_passages(query: str, passages: list[str]) -> tuple[list[float], list[list[float]], _Scale]:
    """Embed a search query and transcript passages with the model, or hashed keywords as a fallback."""
    model = _get_embedder()
    if model:
        try:
            q = next(iter(model.query_embed([query])))
            ps = list(model.passage_embed(passages))
            return [float(x) for x in q], [[float(x) for x in v] for v in ps], MODEL_SCALE
        except Exception as exc:
            logger.warning("Semantic embedding failed (%s); using keyword hashing.", exc)
    return _hash_embed(query), [_hash_embed(t) for t in passages], HASH_SCALE


def cosine_similarity(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0 or nb == 0:
        return 0.0
    return dot / (na * nb)


def search_transcript_moments(
    words: list[dict],
    segments: list[dict],
    query: str,
    top_k: int = 3,
    min_duration: float = 15.0,
    max_duration: float = 60.0,
) -> list[dict[str, Any]]:
    """
    Search transcript segments via semantic cosine similarity to query prompt,
    merge nearby context, and snap strictly to natural sentence pauses.
    """
    if not query.strip() or (not words and not segments):
        return []

    # If segments are empty, group words into 15s chunks
    eval_chunks: list[dict] = []
    if segments:
        for idx, seg in enumerate(segments):
            eval_chunks.append({
                "chunk_id": idx,
                "start": float(seg.get("start", 0.0)),
                "end": float(seg.get("end", 0.0)),
                "text": seg.get("text", "").strip(),
            })
    else:
        # Group words into ~15s windows
        cur_words: list[str] = []
        cur_start = 0.0
        cur_end = 0.0
        for idx, w in enumerate(words):
            if not cur_words:
                cur_start = float(w.get("start", 0.0))
            cur_words.append(w.get("word", ""))
            cur_end = float(w.get("end", 0.0))
            if (cur_end - cur_start) >= 15.0 or idx == len(words) - 1:
                eval_chunks.append({
                    "chunk_id": len(eval_chunks),
                    "start": cur_start,
                    "end": cur_end,
                    "text": " ".join(cur_words),
                })
                cur_words = []

    if not eval_chunks:
        return []

    chunk_texts = [c["text"] for c in eval_chunks]
    query_vec, chunk_vectors, scale = embed_query_and_passages(query, chunk_texts)

    scored: list[tuple[dict, float]] = []
    for c, vec in zip(eval_chunks, chunk_vectors):
        sim = cosine_similarity(query_vec, vec)
        scored.append((c, sim))

    scored.sort(key=lambda item: item[1], reverse=True)
    candidates = [item for item in scored if item[1] >= scale.min_relevance][: max(top_k * 3, 6)]

    hits: list[dict[str, Any]] = []
    for chunk, sim in candidates:
        raw_start = chunk["start"]
        raw_end = chunk["end"]

        # Ensure window is at least min_duration
        if (raw_end - raw_start) < min_duration:
            pad = (min_duration - (raw_end - raw_start)) / 2.0 + 2.0
            raw_start = max(0.0, raw_start - pad)
            raw_end = raw_end + pad

        if words:
            snapped_s, snapped_e = snap_to_sentence_pauses(
                start_sec=raw_start,
                end_sec=raw_end,
                words=words,
                min_dur=min_duration,
                max_dur=max_duration,
            )
        else:
            snapped_s, snapped_e = raw_start, raw_end

        # Avoid overlapping search hits (>5s overlap)
        if any(min(snapped_e, h["end_sec"]) - max(snapped_s, h["start_sec"]) > 5.0 for h in hits):
            continue

        excerpt_words = [
            w.get("word", "")
            for w in words
            if float(w.get("end", 0)) >= snapped_s and float(w.get("start", 0)) <= snapped_e
        ]
        excerpt_text = " ".join(excerpt_words).strip() or chunk["text"]

        hits.append({
            "start_sec": round(snapped_s, 2),
            "end_sec": round(snapped_e, 2),
            "duration": round(snapped_e - snapped_s, 2),
            "score": round(max(0.0, min(1.0, sim)), 4),
            "relevance_pct": int(round(100 * max(0.0, min(1.0, (sim - scale.floor) / (scale.ceiling - scale.floor))))),
            "text": excerpt_text,
            "suggested_title": f"Moment: {query.strip().title()[:40]}",
        })

        if len(hits) >= top_k:
            break

    return hits
