import logging
from pathlib import Path
import subprocess
import tempfile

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


def transcribe_via_groq(
    wav_path: Path,
    api_key: str,
    language: str = "en",
) -> tuple[list[dict], list[dict]]:
    """Transcribe 16kHz audio via Groq whisper-large-v3-turbo with word-level timestamps."""
    if not api_key:
        raise ValueError("GROQ_API_KEY is required for Groq transcription.")

    chunks = _split_audio_for_groq(wav_path)
    all_words: list[dict] = []
    all_segments: list[dict] = []

    with httpx.Client(timeout=180.0) as client:
        for chunk_path, offset in chunks:
            with chunk_path.open("rb") as f:
                data = [
                    ("model", "whisper-large-v3-turbo"),
                    ("response_format", "verbose_json"),
                    ("timestamp_granularities[]", "word"),
                    ("timestamp_granularities[]", "segment"),
                ]
                if language and language != "auto":
                    data.append(("language", language))

                resp = client.post(
                    GROQ_TRANSCRIPTION_URL,
                    headers={"Authorization": f"Bearer {api_key}"},
                    data=data,
                    files={"file": (chunk_path.name, f, "audio/wav")},
                )
            if resp.status_code != 200:
                raise RuntimeError(f"Groq Whisper API error ({resp.status_code}): {resp.text[:300]}")

            payload = resp.json()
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


def transcribe_via_local_whisper(
    wav_path: Path,
    model_name: str = "base",
    language: str = "en",
) -> tuple[list[dict], list[dict]]:
    """Fast local fallback using faster-whisper (int8, beam_size=1)."""
    from faster_whisper import WhisperModel

    model = WhisperModel(model_name, device="cpu", compute_type="int8")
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
