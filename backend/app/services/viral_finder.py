import logging
from pathlib import Path
import re

import numpy as np

logger = logging.getLogger(__name__)

_SENTENCE_END_RE = re.compile(r"[.!?]+[\"'\)\]]*$")

CLIP_LENGTH_BOUNDS: dict[str, tuple[float, float]] = {
    "<30s": (10.0, 29.5),
    "30-60s": (28.0, 60.0),
    "60-90s": (55.0, 90.0),
    "auto": (15.0, 75.0),
}

VIRAL_CLIPS_TOOL = {
    "name": "submit_viral_clips",
    "description": "Submit ranked non-overlapping viral short-form video clip candidates.",
    "input_schema": {
        "type": "object",
        "properties": {
            "clips": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "start_sec": {"type": "number", "description": "Clip start timestamp in seconds"},
                        "end_sec": {"type": "number", "description": "Clip end timestamp in seconds"},
                        "virality_score": {"type": "integer", "minimum": 1, "maximum": 100},
                        "hook_score": {"type": "integer", "minimum": 1, "maximum": 100},
                        "retention_score": {"type": "integer", "minimum": 1, "maximum": 100},
                        "hook_title": {"type": "string", "description": "Punchy short-form title/hook"},
                        "reason": {"type": "string", "description": "Why this moment works as a viral short"},
                        "broll_keywords": {
                            "type": "array",
                            "items": {"type": "string"},
                            "description": "2-4 stock B-roll search keywords for cutaways",
                        },
                    },
                    "required": [
                        "start_sec",
                        "end_sec",
                        "virality_score",
                        "hook_score",
                        "retention_score",
                        "hook_title",
                        "reason",
                        "broll_keywords",
                    ],
                },
            }
        },
        "required": ["clips"],
    },
}


def chunk_transcript_windows(
    chunks: list[dict],
    window_sec: float = 1200.0,
    overlap_sec: float = 120.0,
) -> list[list[dict]]:
    """Split transcript chunks into 20-minute overlapping windows for long-form analysis."""
    if not chunks:
        return []
    ordered = sorted(chunks, key=lambda c: float(c["start_sec"]))
    first_t = float(ordered[0]["start_sec"])
    last_t = float(ordered[-1]["end_sec"])

    if (last_t - first_t) <= window_sec:
        return [ordered]

    step = max(60.0, window_sec - overlap_sec)
    windows: list[list[dict]] = []
    cur_start = first_t
    while cur_start < last_t:
        cur_end = cur_start + window_sec
        win_chunks = [
            c for c in ordered if float(c["end_sec"]) > cur_start and float(c["start_sec"]) < cur_end
        ]
        if win_chunks:
            windows.append(win_chunks)
        if cur_end >= last_t:
            break
        cur_start += step
    return windows


def detect_audio_excitement_peaks(
    audio_wav_path: Path,
    hop_sec: float = 0.5,
    z_threshold: float = 1.4,
    time_offset_sec: float = 0.0,
) -> list[dict]:
    """Detect RMS audio excitement spikes (laughter, cheering, vocal emphasis) using librosa."""
    import librosa

    y, sr = librosa.load(str(audio_wav_path), sr=16000, mono=True)
    if y.size == 0:
        return []

    hop_length = max(256, int(sr * hop_sec))
    frame_length = hop_length * 2
    rms = librosa.feature.rms(y=y, frame_length=frame_length, hop_length=hop_length)[0]
    if rms.size == 0:
        return []

    mean = float(np.mean(rms))
    std = float(np.std(rms))
    if std < 1e-7:
        return []

    z_scores = (rms - mean) / std
    times = librosa.frames_to_time(np.arange(len(rms)), sr=sr, hop_length=hop_length) + time_offset_sec

    peaks: list[dict] = []
    in_peak = False
    peak_start = 0.0
    peak_max_z = 0.0
    peak_max_rms = 0.0

    for t, val, z in zip(times, rms, z_scores):
        if z >= z_threshold:
            if not in_peak:
                in_peak = True
                peak_start = float(t)
                peak_max_z = float(z)
                peak_max_rms = float(val)
            else:
                peak_max_z = max(peak_max_z, float(z))
                peak_max_rms = max(peak_max_rms, float(val))
        elif in_peak:
            peaks.append({
                "start_sec": round(peak_start, 2),
                "end_sec": round(float(t) + hop_sec, 2),
                "z_score": round(peak_max_z, 3),
                "peak_rms": round(peak_max_rms, 5),
            })
            in_peak = False

    if in_peak:
        peaks.append({
            "start_sec": round(peak_start, 2),
            "end_sec": round(float(times[-1]) + hop_sec, 2),
            "z_score": round(peak_max_z, 3),
            "peak_rms": round(peak_max_rms, 5),
        })

    return sorted(peaks, key=lambda p: p["z_score"], reverse=True)


def find_heatmap_peaks(heatmap: list[dict] | None, threshold: float = 0.6) -> list[dict]:
    """Extract high-replay regions from YouTube Most Replayed heatmap data."""
    if not heatmap:
        return []
    return [
        {
            "start_sec": float(h["start_sec"]),
            "end_sec": float(h["end_sec"]),
            "value": float(h["value"]),
        }
        for h in heatmap
        if float(h.get("value", 0.0)) >= threshold
    ]


def snap_to_sentence_pauses(
    start_sec: float,
    end_sec: float,
    words: list[dict],
    min_duration: float = 8.0,
    max_duration: float = 90.0,
    pause_threshold: float = 0.25,
) -> tuple[float, float]:
    """
    Strictly snap clip start_sec and end_sec to word/sentence pause boundaries
    so no word is ever sliced mid-syllable.
    """
    if not words:
        s = max(0.0, float(start_sec))
        e = max(s + min_duration, float(end_sec))
        return round(s, 3), round(min(e, s + max_duration), 3)

    ordered = sorted(words, key=lambda w: float(w["start"]))
    total_start = float(ordered[0]["start"])
    total_end = float(ordered[-1]["end"])
    if total_end - total_start <= min_duration:
        return round(total_start, 3), round(total_end, 3)

    # Identify clean start boundaries (first word, after sentence end, or after a pause >= pause_threshold)
    start_candidates: list[tuple[int, float, int]] = [(0, float(ordered[0]["start"]), 2)]
    end_candidates: list[tuple[int, float, int]] = []

    for i in range(len(ordered) - 1):
        cur_w = ordered[i]
        next_w = ordered[i + 1]
        gap = float(next_w["start"]) - float(cur_w["end"])
        is_sent_end = bool(_SENTENCE_END_RE.search(str(cur_w["word"])))

        if is_sent_end or gap >= pause_threshold:
            priority = 3 if (is_sent_end and gap >= pause_threshold) else (2 if is_sent_end else 1)
            start_candidates.append((i + 1, float(next_w["start"]), priority))
            end_candidates.append((i, float(cur_w["end"]), priority))

    end_candidates.append((len(ordered) - 1, float(ordered[-1]["end"]), 2))

    # Pick start boundary closest to start_sec (preferring sentence boundaries within +/- 4s)
    best_start_idx, best_start_t, _ = min(
        start_candidates,
        key=lambda c: abs(c[1] - start_sec) - (0.6 * c[2] if abs(c[1] - start_sec) <= 4.0 else 0.0),
    )

    # Pick end boundary satisfying min_duration <= (end - start) <= max_duration
    valid_ends = [
        c for c in end_candidates
        if c[0] >= best_start_idx and (min_duration <= (c[1] - best_start_t) <= max_duration)
    ]

    if valid_ends:
        _, best_end_t, _ = min(
            valid_ends,
            key=lambda c: abs(c[1] - end_sec) - (0.6 * c[2] if abs(c[1] - end_sec) <= 5.0 else 0.0),
        )
    else:
        # Relax duration constraints slightly while still honoring word boundaries
        after_start = [c for c in end_candidates if c[0] >= best_start_idx and (c[1] - best_start_t) >= 4.0]
        if after_start:
            target_e = max(best_start_t + min_duration, min(end_sec, best_start_t + max_duration))
            _, best_end_t, _ = min(after_start, key=lambda c: abs(c[1] - target_e))
        else:
            best_end_t = float(ordered[-1]["end"])

    if best_end_t <= best_start_t:
        best_end_t = float(ordered[-1]["end"])

    return round(best_start_t, 3), round(best_end_t, 3)


def _interval_iou(a_start: float, a_end: float, b_start: float, b_end: float) -> float:
    inter = max(0.0, min(a_end, b_end) - max(a_start, b_start))
    if inter <= 0:
        return 0.0
    union = (a_end - a_start) + (b_end - b_start) - inter
    return inter / union if union > 0 else 0.0


def select_non_overlapping_clips(
    candidates: list[dict],
    num_clips: int,
    max_overlap_iou: float = 0.15,
) -> list[dict]:
    """Select top-N non-overlapping viral clips sorted by virality_score."""
    ranked = sorted(candidates, key=lambda c: int(c.get("virality_score", 0)), reverse=True)
    selected: list[dict] = []
    for cand in ranked:
        if any(
            _interval_iou(cand["start_sec"], cand["end_sec"], s["start_sec"], s["end_sec"]) > max_overlap_iou
            for s in selected
        ):
            continue
        selected.append(cand)
        if len(selected) >= num_clips:
            break

    for idx, item in enumerate(selected, start=1):
        item["rank"] = idx
    return selected


def _heuristic_viral_candidates(
    chunks: list[dict],
    audio_peaks: list[dict],
    heatmap_peaks: list[dict],
    min_dur: float,
    max_dur: float,
    num_clips: int,
) -> list[dict]:
    """Deterministic multi-signal scorer used when ANTHROPIC_API_KEY is absent."""
    if not chunks:
        return []

    target_dur = (min_dur + max_dur) / 2.0
    hook_words = {"secret", "never", "always", "why", "how", "mistake", "truth", "crazy", "insane", "money", "stop"}
    candidates: list[dict] = []

    i = 0
    while i < len(chunks):
        start_t = float(chunks[i]["start_sec"])
        j = i
        collected_text: list[str] = []
        while j < len(chunks) and (float(chunks[j]["end_sec"]) - start_t) < target_dur:
            collected_text.append(chunks[j]["text"])
            j += 1
        end_t = float(chunks[min(j, len(chunks) - 1)]["end_sec"])
        full_text = " ".join(collected_text).strip()
        if not full_text:
            i += 1
            continue

        # Audio excitement overlap
        audio_boost = 0.0
        for p in audio_peaks:
            if p["end_sec"] >= start_t and p["start_sec"] <= end_t:
                audio_boost = max(audio_boost, min(25.0, float(p["z_score"]) * 7.5))

        # YouTube heatmap overlap
        heatmap_boost = 0.0
        for h in heatmap_peaks:
            if h["end_sec"] >= start_t and h["start_sec"] <= end_t:
                heatmap_boost = max(heatmap_boost, float(h["value"]) * 25.0)

        # Hook lexical richness
        lower_tokens = set(re.findall(r"[a-z]+", full_text.lower()))
        lexical_hits = len(lower_tokens & hook_words)
        question_bonus = 8 if "?" in full_text[:120] else 0
        hook_score = int(min(98, 55 + lexical_hits * 7 + question_bonus + audio_boost * 0.4))
        retention_score = int(min(97, 58 + heatmap_boost * 0.7 + audio_boost * 0.5))
        virality_score = int(min(99, round(0.45 * hook_score + 0.35 * retention_score + 0.20 * (60 + audio_boost + heatmap_boost))))

        first_sentence = re.split(r"[.!?]", full_text)[0].strip()
        title = (first_sentence[:65] + "...") if len(first_sentence) > 68 else (first_sentence or "Highlight Moment")
        words_for_kw = [w for w in re.findall(r"[a-zA-Z]{5,}", full_text)][:3] or ["speaker", "studio"]

        candidates.append({
            "start_sec": start_t,
            "end_sec": end_t,
            "virality_score": virality_score,
            "hook_score": hook_score,
            "retention_score": retention_score,
            "hook_title": title,
            "reason": "Multi-signal highlight combining vocal emphasis, hook phrasing, and pacing.",
            "broll_keywords": words_for_kw,
        })
        i = max(i + 1, j)

    return sorted(candidates, key=lambda c: c["virality_score"], reverse=True)[: max(num_clips * 2, 6)]


def _analyze_window_with_claude(
    window_chunks: list[dict],
    audio_peaks: list[dict],
    heatmap_peaks: list[dict],
    min_dur: float,
    max_dur: float,
    num_clips: int,
    api_key: str,
    model_name: str,
) -> list[dict]:
    import anthropic

    win_start = float(window_chunks[0]["start_sec"])
    win_end = float(window_chunks[-1]["end_sec"])

    transcript_lines = [
        f"[{c['start_sec']:.2f}-{c['end_sec']:.2f}] ({c['speaker']}): {c['text']}"
        for c in window_chunks
    ]
    win_audio = [p for p in audio_peaks if p["end_sec"] >= win_start and p["start_sec"] <= win_end][:25]
    win_heat = [h for h in heatmap_peaks if h["end_sec"] >= win_start and h["start_sec"] <= win_end][:25]

    prompt = (
        f"You are an expert viral short-form video producer (TikTok, Reels, YouTube Shorts).\n"
        f"Analyze this transcript window ({win_start:.1f}s to {win_end:.1f}s) along with audio excitement peaks "
        f"and YouTube 'Most Replayed' heatmap spikes.\n"
        f"Return up to {num_clips} non-overlapping clips, each strictly between {min_dur:.0f}s and {max_dur:.0f}s.\n"
        f"Choose clips with an irresistible opening hook in the first 3 seconds, strong emotional/curiosity payoff, "
        f"and complete thought boundaries.\n\n"
        f"AUDIO EXCITEMENT SPIKES (librosa RMS z-score peaks):\n{win_audio}\n\n"
        f"YOUTUBE MOST REPLAYED PEAKS:\n{win_heat}\n\n"
        f"DIARIZED TRANSCRIPT:\n" + "\n".join(transcript_lines)
    )

    client = anthropic.Anthropic(api_key=api_key)
    response = client.messages.create(
        model=model_name,
        max_tokens=4096,
        tools=[VIRAL_CLIPS_TOOL],
        tool_choice={"type": "tool", "name": "submit_viral_clips"},
        messages=[{"role": "user", "content": prompt}],
    )

    for block in response.content:
        if getattr(block, "type", None) == "tool_use" and block.name == "submit_viral_clips":
            return list(block.input.get("clips", []))
    return []


def detect_viral_moments(
    chunks: list[dict],
    words: list[dict],
    audio_peaks: list[dict],
    heatmap_peaks: list[dict],
    clip_length_pref: str = "30-60s",
    num_clips: int = 5,
    anthropic_api_key: str = "",
    model_name: str = "claude-sonnet-5-5",
) -> list[dict]:
    """
    Combine diarized 20-min transcript windows, librosa audio spikes, and YouTube heatmap peaks
    to detect, score, sentence-snap, and rank non-overlapping viral clips.
    """
    if not chunks:
        return []

    min_dur, max_dur = CLIP_LENGTH_BOUNDS.get(clip_length_pref, CLIP_LENGTH_BOUNDS["30-60s"])
    windows = chunk_transcript_windows(chunks, window_sec=1200.0, overlap_sec=120.0)
    raw_candidates: list[dict] = []

    if anthropic_api_key:
        for win in windows:
            try:
                found = _analyze_window_with_claude(
                    window_chunks=win,
                    audio_peaks=audio_peaks,
                    heatmap_peaks=heatmap_peaks,
                    min_dur=min_dur,
                    max_dur=max_dur,
                    num_clips=num_clips,
                    api_key=anthropic_api_key,
                    model_name=model_name,
                )
                raw_candidates.extend(found)
            except Exception as exc:
                logger.warning("Claude viral analysis failed for window (%s); using heuristic fallback.", exc)

    if not raw_candidates:
        raw_candidates = _heuristic_viral_candidates(
            chunks=chunks,
            audio_peaks=audio_peaks,
            heatmap_peaks=heatmap_peaks,
            min_dur=min_dur,
            max_dur=max_dur,
            num_clips=num_clips,
        )

    snapped_candidates: list[dict] = []
    for cand in raw_candidates:
        s, e = snap_to_sentence_pauses(
            start_sec=float(cand["start_sec"]),
            end_sec=float(cand["end_sec"]),
            words=words,
            min_duration=min_dur,
            max_duration=max_dur,
        )
        snapped_candidates.append({
            **cand,
            "start_sec": s,
            "end_sec": e,
            "virality_score": int(max(1, min(100, cand.get("virality_score", 75)))),
            "hook_score": int(max(1, min(100, cand.get("hook_score", 75)))),
            "retention_score": int(max(1, min(100, cand.get("retention_score", 75)))),
            "broll_keywords": list(cand.get("broll_keywords") or [])[:5],
        })

    return select_non_overlapping_clips(snapped_candidates, num_clips=num_clips)
