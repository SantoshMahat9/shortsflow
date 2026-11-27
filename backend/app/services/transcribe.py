import logging
from pathlib import Path
import re

logger = logging.getLogger(__name__)


def resolve_whisper_device(device_pref: str = "auto") -> tuple[str, str]:
    """Select GPU cuda/float16 when available or CPU int8 otherwise."""
    if device_pref == "cpu":
        return "cpu", "int8"
    if device_pref == "cuda":
        return "cuda", "float16"
    try:
        import torch

        if torch.cuda.is_available():
            return "cuda", "float16"
    except Exception:
        pass
    return "cpu", "int8"


def transcribe_audio_words(
    audio_wav_path: Path,
    model_name: str = "large-v3-turbo",
    device_pref: str = "auto",
    language: str | None = None,
    auto_translate: bool = False,
    time_offset_sec: float = 0.0,
) -> tuple[list[dict], str]:
    """Run faster-whisper with word-level timestamps and optional translation to English."""
    from faster_whisper import WhisperModel

    device, compute_type = resolve_whisper_device(device_pref)
    logger.info("Loading faster-whisper model=%s device=%s compute=%s", model_name, device, compute_type)
    model = WhisperModel(model_name, device=device, compute_type=compute_type)

    task = "translate" if auto_translate else "transcribe"
    lang_arg = None if (not language or language == "auto") else language

    segments, info = model.transcribe(
        str(audio_wav_path),
        language=lang_arg,
        task=task,
        word_timestamps=True,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 300},
    )

    words: list[dict] = []
    for seg in segments:
        if getattr(seg, "words", None):
            for w in seg.words:
                text = (w.word or "").strip()
                if not text:
                    continue
                words.append({
                    "word": text,
                    "start": round(float(w.start) + time_offset_sec, 3),
                    "end": round(float(w.end) + time_offset_sec, 3),
                    "probability": round(float(getattr(w, "probability", 1.0)), 4),
                    "speaker": "SPEAKER_00",
                })
        else:
            # Fallback if a segment lacks word entries
            seg_text = (seg.text or "").strip()
            if seg_text:
                tokens = seg_text.split()
                dur = max(0.1, float(seg.end) - float(seg.start))
                step = dur / len(tokens)
                for idx, tok in enumerate(tokens):
                    w_start = float(seg.start) + idx * step + time_offset_sec
                    w_end = w_start + step
                    words.append({
                        "word": tok,
                        "start": round(w_start, 3),
                        "end": round(w_end, 3),
                        "probability": 1.0,
                        "speaker": "SPEAKER_00",
                    })

    detected_lang = getattr(info, "language", None) or (language or "en")
    return words, detected_lang


def diarize_audio(audio_wav_path: Path, hf_token: str = "", time_offset_sec: float = 0.0) -> list[dict]:
    """Run pyannote.audio speaker diarization when HF_TOKEN is configured."""
    if not hf_token:
        logger.info("HF_TOKEN not configured; skipping pyannote speaker diarization (single-speaker default).")
        return []

    try:
        from pyannote.audio import Pipeline
        import torch

        pipeline = Pipeline.from_pretrained("pyannote/speaker-diarization-3.1", use_auth_token=hf_token)
        if torch.cuda.is_available():
            pipeline.to(torch.device("cuda"))

        diarization = pipeline(str(audio_wav_path))
        segments: list[dict] = []
        for turn, _, speaker in diarization.itertracks(yield_label=True):
            segments.append({
                "start": round(float(turn.start) + time_offset_sec, 3),
                "end": round(float(turn.end) + time_offset_sec, 3),
                "speaker": str(speaker),
            })
        return segments
    except Exception as exc:
        logger.warning("pyannote diarization failed (%s); falling back to single speaker.", exc)
        return []


def assign_speakers_to_words(words: list[dict], speaker_segments: list[dict]) -> list[dict]:
    """Assign each word to the speaker segment with maximum temporal overlap (or nearest midpoint)."""
    if not words or not speaker_segments:
        return [dict(w, speaker=w.get("speaker", "SPEAKER_00")) for w in words]

    ordered_segs = sorted(speaker_segments, key=lambda s: s["start"])
    result: list[dict] = []

    for w in words:
        w_start = float(w["start"])
        w_end = float(w["end"])
        w_mid = (w_start + w_end) / 2.0

        best_speaker = "SPEAKER_00"
        best_overlap = -1.0
        for seg in ordered_segs:
            overlap = min(w_end, seg["end"]) - max(w_start, seg["start"])
            if overlap > best_overlap:
                best_overlap = overlap
                best_speaker = seg["speaker"]

        if best_overlap <= 0.0:
            nearest = min(ordered_segs, key=lambda s: abs(((s["start"] + s["end"]) / 2.0) - w_mid))
            best_speaker = nearest["speaker"]

        updated = dict(w)
        updated["speaker"] = best_speaker
        result.append(updated)

    return result


_SENTENCE_END_RE = re.compile(r"[.!?]+[\"'\)\]]*$")


def build_transcript_chunks(
    words: list[dict],
    max_chunk_sec: float = 25.0,
    pause_split_sec: float = 0.85,
) -> list[dict]:
    """Group diarized words into speaker-coherent, sentence-aware chunks for DB + pgvector."""
    if not words:
        return []

    chunks: list[dict] = []
    current_words: list[dict] = []

    def _flush() -> None:
        if not current_words:
            return
        speaker_counts: dict[str, int] = {}
        for cw in current_words:
            sp = cw.get("speaker", "SPEAKER_00")
            speaker_counts[sp] = speaker_counts.get(sp, 0) + 1
        dominant_speaker = max(speaker_counts, key=speaker_counts.get)
        chunks.append({
            "chunk_index": len(chunks),
            "start_sec": round(float(current_words[0]["start"]), 3),
            "end_sec": round(float(current_words[-1]["end"]), 3),
            "speaker": dominant_speaker,
            "text": " ".join(cw["word"] for cw in current_words).strip(),
            "words": current_words.copy(),
        })
        current_words.clear()

    for idx, w in enumerate(words):
        if current_words:
            prev = current_words[-1]
            gap = float(w["start"]) - float(prev["end"])
            chunk_dur = float(w["end"]) - float(current_words[0]["start"])
            speaker_changed = w.get("speaker") != prev.get("speaker")
            sentence_ended = bool(_SENTENCE_END_RE.search(prev["word"]))

            if speaker_changed and (len(current_words) >= 3 or sentence_ended or gap >= 0.4):
                _flush()
            elif gap >= pause_split_sec and len(current_words) >= 4:
                _flush()
            elif chunk_dur >= max_chunk_sec and (sentence_ended or gap >= 0.25):
                _flush()
            elif chunk_dur >= max_chunk_sec * 1.35:
                _flush()

        current_words.append(w)

    _flush()
    return chunks
