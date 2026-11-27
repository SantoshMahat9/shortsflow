from functools import lru_cache
import logging
from pathlib import Path
import shutil
import subprocess
import tempfile
import time

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import TranscriptCache
from app.pipeline.audio import resolve_ffmpeg_binaries

logger = logging.getLogger(__name__)

GROQ_TRANSCRIPTION_URL = "https://api.groq.com/openai/v1/audio/transcriptions"
MAX_GROQ_BYTES = 22 * 1024 * 1024  # keep safely below Groq's 25MB limit


def _split_audio_for_groq(wav_path: Path, max_chunk_sec: int = 600) -> list[tuple[Path, float]]:
    """Split large WAV files into <=10m MP3/FLAC-free WAV or compressed 64k MP3 chunks for Groq."""
    if wav_path.stat().st_size <= MAX_GROQ_BYTES:
        return [(wav_path, 0.0)]

    ffmpeg_bin, _ = resolve_ffmpeg_binaries()
    tmp_dir = Path(tempfile.mkdtemp(prefix="sf_groq_"))
    pattern = str(tmp_dir / "part_%03d.mp3")
    proc = subprocess.run(
        [
            ffmpeg_bin,
            "-y",
            "-i",
            str(wav_path),
            "-f",
            "segment",
            "-segment_time",
            str(max_chunk_sec),
            "-ac",
            "1",
            "-ar",
            "16000",
            "-b:a",
            "64k",
            pattern,
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"Audio chunk split for Groq failed: {proc.stderr.strip()}")

    parts = sorted(tmp_dir.glob("part_*.mp3"))
    return [(part, float(idx * max_chunk_sec)) for idx, part in enumerate(parts)]


def _post_groq_chunk(client: httpx.Client, chunk_path: Path, api_key: str, language: str) -> dict:
    """POST one audio chunk to Groq, retrying rate limits and transient server errors."""
    # httpx needs a dict here (a list of tuples, as requests accepts, fails to encode at all);
    # a list value sends the repeated timestamp_granularities[] field.
    data: dict[str, str | list[str]] = {
        "model": "whisper-large-v3-turbo",
        "response_format": "verbose_json",
        "timestamp_granularities[]": ["word", "segment"],
    }
    if language and language != "auto":
        data["language"] = language
    mime = "audio/mpeg" if chunk_path.suffix.lower() == ".mp3" else "audio/wav"

    for attempt in range(4):
        with chunk_path.open("rb") as f:
            resp = client.post(
                GROQ_TRANSCRIPTION_URL,
                headers={"Authorization": f"Bearer {api_key}"},
                data=data,
                files={"file": (chunk_path.name, f, mime)},
            )
        if resp.status_code == 200:
            return resp.json()
        if resp.status_code in (429, 500, 502, 503, 504) and attempt < 3:
            try:
                wait = float(resp.headers.get("retry-after", ""))
            except ValueError:
                wait = 2.0 * (attempt + 1)
            time.sleep(min(30.0, max(1.0, wait)))
            continue
        raise RuntimeError(f"Groq Whisper API error ({resp.status_code}): {resp.text[:300]}")
    raise RuntimeError("Groq Whisper API kept failing after retries")


def _collect_groq_payload(payload: dict, offset: float, all_words: list[dict], all_segments: list[dict]) -> None:
    for w in payload.get("words") or []:
        text = (w.get("word") or "").strip()
        if not text:
            continue
        all_words.append({
            "word": text,
            "start": round(float(w["start"]) + offset, 3),
            "end": round(float(w["end"]) + offset, 3),
        })
    for seg in payload.get("segments") or []:
        seg_text = (seg.get("text") or "").strip()
        if not seg_text:
            continue
        all_segments.append({
            "start": round(float(seg["start"]) + offset, 3),
            "end": round(float(seg["end"]) + offset, 3),
            "text": seg_text,
        })


def transcribe_via_groq(
    wav_path: Path,
    api_key: str,
    language: str = "en",
) -> tuple[list[dict], list[dict]]:
    """Transcribe 16kHz audio via Groq whisper-large-v3-turbo with word-level timestamps."""
    if not api_key:
        raise ValueError("GROQ_API_KEY is required for Groq transcription.")

    chunks = _split_audio_for_groq(wav_path)
    chunk_dir = chunks[0][0].parent if chunks and chunks[0][0] != wav_path else None
    all_words: list[dict] = []
    all_segments: list[dict] = []

    try:
        with httpx.Client(timeout=180.0) as client:
            for chunk_path, offset in chunks:
                payload = _post_groq_chunk(client, chunk_path, api_key, language)
                _collect_groq_payload(payload, offset, all_words, all_segments)
    finally:
        if chunk_dir is not None:
            shutil.rmtree(chunk_dir, ignore_errors=True)  # split chunks used to pile up in the temp folder

    if not all_words and all_segments:
        # Synthesize word timings evenly if Groq returned segments without words
        for seg in all_segments:
            tokens = seg["text"].split()
            if not tokens:
                continue
            step = max(0.05, (seg["end"] - seg["start"]) / len(tokens))
            for i, tok in enumerate(tokens):
                all_words.append({
                    "word": tok,
                    "start": round(seg["start"] + i * step, 3),
                    "end": round(seg["start"] + (i + 1) * step, 3),
                })

    return all_words, all_segments


@lru_cache(maxsize=2)
def _load_whisper_model(model_name: str):
    """Load faster-whisper once per process; it was reloaded from disk for every job."""
    from faster_whisper import WhisperModel

    return WhisperModel(model_name, device="cpu", compute_type="int8")


def transcribe_via_local_whisper(
    wav_path: Path,
    model_name: str = "base",
    language: str = "en",
) -> tuple[list[dict], list[dict]]:
    """Fast local fallback using faster-whisper (int8, beam_size=1)."""
    model = _load_whisper_model(model_name)
    lang_arg = None if (not language or language == "auto") else language
    segments_iter, _ = model.transcribe(
        str(wav_path),
        language=lang_arg,
        beam_size=1,
        word_timestamps=True,
        vad_filter=True,
    )

    words: list[dict] = []
    segments: list[dict] = []
    for seg in segments_iter:
        seg_text = (seg.text or "").strip()
        if seg_text:
            segments.append({
                "start": round(float(seg.start), 3),
                "end": round(float(seg.end), 3),
                "text": seg_text,
            })
        if getattr(seg, "words", None):
            for w in seg.words:
                text = (w.word or "").strip()
                if not text:
                    continue
                words.append({
                    "word": text,
                    "start": round(float(w.start), 3),
                    "end": round(float(w.end), 3),
                })

    return words, segments


def transcribe_with_cache(
    db: Session,
    file_sha256: str,
    wav_path: Path,
    backend: str = "groq",
    groq_api_key: str = "",
    local_model: str = "base",
    language: str = "en",
) -> tuple[list[dict], list[dict], bool]:
    """
    Look up transcript by (file_sha256, language) in SQLite first.
    On miss, run Groq whisper-large-v3-turbo (default) or local faster-whisper (int8, beam_size=1).
    Returns (words, segments, cache_hit).
    """
    cached = db.scalar(
        select(TranscriptCache).where(
            TranscriptCache.file_sha256 == file_sha256,
            TranscriptCache.language == (language or "en"),
        )
    )
    if cached is not None:
        return list(cached.words or []), list(cached.segments or []), True

    use_groq = backend == "groq" and bool(groq_api_key)
    used_backend = "groq" if use_groq else "local"

    if use_groq:
        words, segments = transcribe_via_groq(wav_path, api_key=groq_api_key, language=language)
    else:
        if backend == "groq" and not groq_api_key:
            logger.info("GROQ_API_KEY not set; falling back to local faster-whisper (int8, beam_size=1).")
        words, segments = transcribe_via_local_whisper(wav_path, model_name=local_model, language=language)

    db.add(
        TranscriptCache(
            file_sha256=file_sha256,
            language=language or "en",
            backend_used=used_backend,
            words=words,
            segments=segments,
        )
    )
    db.commit()
    return words, segments, False
