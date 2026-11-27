from concurrent.futures import ThreadPoolExecutor, as_completed
import logging
import re

logger = logging.getLogger(__name__)

_SENTENCE_END_RE = re.compile(r"[.!?]+[\"'\)\]]*$")

LENGTH_BOUNDS: dict[str, tuple[float, float]] = {
    "<30s": (10.0, 29.5),
    "30-60s": (28.0, 60.0),
    "60-90s": (55.0, 90.0),
    "auto": (15.0, 75.0),
}

MOMENTS_TOOL = {
    "name": "submit_moments",
    "description": "Return ranked non-overlapping viral YouTube Shorts moments.",
    "input_schema": {
        "type": "object",
        "properties": {
            "moments": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "start_sec": {"type": "number"},
                        "end_sec": {"type": "number"},
                        "virality_score": {"type": "integer", "minimum": 1, "maximum": 100},
                        "hook_title": {"type": "string", "description": "3-6 word hook shown in first 3 seconds"},
                        "title": {"type": "string", "description": "YouTube Shorts title under 90 chars"},
                        "description": {"type": "string", "description": "Short engaging description"},
                        "hashtags": {"type": "array", "items": {"type": "string"}},
                        "reason": {"type": "string"},
                    },
                    "required": [
                        "start_sec",
                        "end_sec",
                        "virality_score",
                        "hook_title",
                        "title",
                        "description",
                        "hashtags",
                        "reason",
                    ],
                },
            }
        },
        "required": ["moments"],
    },
}


MOMENTS_SYSTEM_PROMPT = """You are a short-form video editor choosing clips from long videos for YouTube Shorts.

A clip is worth posting when a viewer who has never seen the original video would watch it to the end:
- The first sentence grabs attention on its own: a bold claim, a surprising number, a question, conflict,
  or the start of a story. Never start mid-thought or on filler ("so", "um", "anyway", "like I said").
- It is self-contained: no "as I said earlier" or references to things the viewer cannot see.
- It pays off: it ends on the answer, punchline, reveal or conclusion, not halfway through the explanation.
- It is dense: little dead air, tangents or repetition.

Skip intros, sponsor reads, housekeeping ("like and subscribe") and outros.

virality_score is your honest 1-100 estimate of how well the clip would hold a cold viewer. Spread scores out:
90+ is rare and exceptional, 70-89 is solid, below 60 should usually not be picked at all.
hook_title is 3-6 punchy words shown on screen in the first 3 seconds; it teases the payoff without giving it
away and does not just repeat the first spoken line. title is under 90 characters, plain and specific (no
clickbait the clip cannot deliver). description is 1-2 sentences. Give 3-5 relevant hashtags.
reason is one sentence naming the hook and the payoff."""


def split_transcript_windows(
    segments: list[dict],
    window_sec: float = 900.0,
    overlap_sec: float = 90.0,
) -> list[list[dict]]:
    """Partition transcript segments into overlapping windows for parallel Claude calls."""
    if not segments:
        return []
    ordered = sorted(segments, key=lambda s: float(s["start"]))
    first_t = float(ordered[0]["start"])
    last_t = float(ordered[-1]["end"])
    if (last_t - first_t) <= window_sec:
        return [ordered]

    step = max(60.0, window_sec - overlap_sec)
    windows: list[list[dict]] = []
    cur = first_t
    while cur < last_t:
        end = cur + window_sec
        chunk = [s for s in ordered if float(s["end"]) > cur and float(s["start"]) < end]
        if chunk:
            windows.append(chunk)
        if end >= last_t:
            break
        cur += step
    return windows


def snap_to_sentence_pauses(
    start_sec: float,
    end_sec: float,
    words: list[dict],
    min_dur: float = 10.0,
    max_dur: float = 65.0,
    pause_threshold: float = 0.25,
) -> tuple[float, float]:
    """Snap clip boundaries strictly to sentence/pause word edges so no word is cut mid-syllable."""
    if not words:
        s = max(0.0, float(start_sec))
        e = max(s + min_dur, min(s + max_dur, float(end_sec)))
        return round(s, 3), round(e, 3)

    ordered = sorted(words, key=lambda w: float(w["start"]))
    total_start = float(ordered[0]["start"])
    total_end = float(ordered[-1]["end"])
    if (total_end - total_start) <= min_dur:
        return round(total_start, 3), round(total_end, 3)

    start_cands: list[tuple[int, float, int]] = [(0, float(ordered[0]["start"]), 2)]
    end_cands: list[tuple[int, float, int]] = []

    for i in range(len(ordered) - 1):
        cw = ordered[i]
        nw = ordered[i + 1]
        gap = float(nw["start"]) - float(cw["end"])
        sent_end = bool(_SENTENCE_END_RE.search(str(cw["word"])))
        if sent_end or gap >= pause_threshold:
            prio = 3 if (sent_end and gap >= pause_threshold) else (2 if sent_end else 1)
            start_cands.append((i + 1, float(nw["start"]), prio))
            end_cands.append((i, float(cw["end"]), prio))

    end_cands.append((len(ordered) - 1, float(ordered[-1]["end"]), 2))

    best_s_idx, best_s_t, _ = min(
        start_cands,
        key=lambda c: abs(c[1] - start_sec) - (0.6 * c[2] if abs(c[1] - start_sec) <= 4.0 else 0.0),
    )

    valid_ends = [
        c for c in end_cands if c[0] >= best_s_idx and min_dur <= (c[1] - best_s_t) <= max_dur
    ]
    if valid_ends:
        _, best_e_t, _ = min(
            valid_ends,
            key=lambda c: abs(c[1] - end_sec) - (0.6 * c[2] if abs(c[1] - end_sec) <= 5.0 else 0.0),
        )
    else:
        after = [c for c in end_cands if c[0] >= best_s_idx and (c[1] - best_s_t) >= 4.0]
        if after:
            target = max(best_s_t + min_dur, min(end_sec, best_s_t + max_dur))
            _, best_e_t, _ = min(after, key=lambda c: abs(c[1] - target))
        else:
            best_e_t = total_end

    return round(best_s_t, 3), round(max(best_e_t, best_s_t + 1.0), 3)


def select_non_overlapping_moments(candidates: list[dict], num_clips: int, max_iou: float = 0.15) -> list[dict]:
    """Rank candidates by virality_score and remove overlapping ranges."""
    def _iou(a0: float, a1: float, b0: float, b1: float) -> float:
        inter = max(0.0, min(a1, b1) - max(a0, b0))
        if inter <= 0:
            return 0.0
        union = (a1 - a0) + (b1 - b0) - inter
        return inter / union if union > 0 else 0.0

    ranked = sorted(candidates, key=lambda c: int(c.get("virality_score", 0)), reverse=True)
    picked: list[dict] = []
    for cand in ranked:
        if any(_iou(cand["start_sec"], cand["end_sec"], p["start_sec"], p["end_sec"]) > max_iou for p in picked):
            continue
        picked.append(cand)
        if len(picked) >= num_clips:
            break

    for rank, item in enumerate(picked, start=1):
        item["rank"] = rank
    return picked


def _call_claude_window(
    window_segs: list[dict],
    min_dur: float,
    max_dur: float,
    num_clips: int,
    api_key: str,
    model_name: str,
) -> list[dict]:
    import anthropic

    lines = [f"[{s['start']:.2f}-{s['end']:.2f}] {s['text']}" for s in window_segs]
    prompt = (
        f"Pick up to {num_clips} moments from this transcript that would work as standalone YouTube Shorts, "
        f"each {min_dur:.0f}-{max_dur:.0f} seconds long.\n\n"
        "Timestamps in [start-end] brackets are seconds in the full video; return start_sec/end_sec on that "
        "same timeline, starting at the beginning of a sentence and ending after a complete thought.\n\n"
        "<transcript>\n" + "\n".join(lines) + "\n</transcript>"
    )
    client = anthropic.Anthropic(api_key=api_key)
    resp = client.messages.create(
        model=model_name,
        max_tokens=4096,
        system=MOMENTS_SYSTEM_PROMPT,
        tools=[MOMENTS_TOOL],
        tool_choice={"type": "tool", "name": "submit_moments"},
        messages=[{"role": "user", "content": prompt}],
    )
    for block in resp.content:
        if getattr(block, "type", None) == "tool_use" and block.name == "submit_moments":
            return list(block.input.get("moments", []))
    return []


def _heuristic_moments(
    words: list[dict],
    segments: list[dict],
    duration_sec: float,
    min_dur: float,
    max_dur: float,
    num_clips: int,
) -> list[dict]:
    """Fast deterministic fallback when ANTHROPIC_API_KEY is absent or transcript is sparse."""
    total = max(duration_sec, float(words[-1]["end"]) if words else 0.0)
    if total <= 0:
        return []

    target_dur = min(max_dur, max(min_dur, total / max(1, num_clips)))
    step = max(target_dur, total / max(1, num_clips))
    candidates: list[dict] = []

    if not segments:
        # Evenly space clips across duration (useful for synthetic sample videos)
        for idx in range(num_clips):
            s = round(idx * step, 2)
            if s + 5.0 >= total:
                break
            e = round(min(total, s + target_dur), 2)
            candidates.append({
                "start_sec": s,
                "end_sec": e,
                "virality_score": max(72, 92 - idx * 3),
                "hook_title": f"HIGHLIGHT #{idx + 1}",
                "title": f"Key Moment #{idx + 1} — Watch Until The End #shorts",
                "description": "Auto-extracted high-energy highlight clip.",
                "hashtags": ["#shorts", "#youtube", "#highlights"],
                "reason": "Evenly spaced high-retention highlight window.",
            })
        return candidates

    i = 0
    while i < len(segments):
        s_t = float(segments[i]["start"])
        j = i
        texts: list[str] = []
        while j < len(segments) and (float(segments[j]["end"]) - s_t) < target_dur:
            texts.append(segments[j]["text"])
            j += 1
        e_t = float(segments[min(j, len(segments) - 1)]["end"])
        joined = " ".join(texts).strip()
        first_line = re.split(r"[.!?]", joined)[0].strip() or f"Highlight #{len(candidates) + 1}"
        hook = " ".join(first_line.split()[:5]).upper() or "WATCH THIS"
        score = min(96, 74 + (6 if "?" in joined else 0) + (5 if "!" in joined else 0) + min(10, len(joined.split()) // 12))
        candidates.append({
            "start_sec": s_t,
            "end_sec": e_t,
            "virality_score": score,
            "hook_title": hook[:48],
            "title": (first_line[:75] + " #shorts") if len(first_line) > 75 else f"{first_line} #shorts",
            "description": joined[:220],
            "hashtags": ["#shorts", "#viral", "#clip"],
            "reason": "Strong opening phrase and complete spoken thought.",
        })
        i = max(i + 1, j)

    return candidates


def find_moments_parallel(
    words: list[dict],
    segments: list[dict],
    duration_sec: float,
    num_clips: int = 5,
    clip_length: str = "30-60s",
    anthropic_api_key: str = "",
    model_name: str = "claude-sonnet-5-5",
) -> list[dict]:
    """Run Claude moment selection on transcript windows in parallel, then snap & deduplicate."""
    min_dur, max_dur = LENGTH_BOUNDS.get(clip_length, LENGTH_BOUNDS["30-60s"])
    if duration_sec > 0 and duration_sec < min_dur:
        min_dur = max(4.0, duration_sec * 0.4)

    windows = split_transcript_windows(segments)
    raw: list[dict] = []

    if anthropic_api_key and windows:
        with ThreadPoolExecutor(max_workers=min(4, len(windows))) as pool:
            futures = [
                pool.submit(_call_claude_window, win, min_dur, max_dur, num_clips, anthropic_api_key, model_name)
                for win in windows
            ]
            for fut in as_completed(futures):
                try:
                    raw.extend(fut.result())
                except Exception as exc:
                    logger.warning("Parallel Claude moment window failed (%s)", exc)

    if not raw:
        raw = _heuristic_moments(words, segments, duration_sec, min_dur, max_dur, num_clips)

    snapped: list[dict] = []
    for item in raw:
        s, e = snap_to_sentence_pauses(
            float(item["start_sec"]),
            float(item["end_sec"]),
            words=words,
            min_dur=min_dur,
            max_dur=max_dur,
        )
        tags = [t if str(t).startswith("#") else f"#{t}" for t in (item.get("hashtags") or ["#shorts"])][:6]
        snapped.append({
            **item,
            "start_sec": s,
            "end_sec": e,
            "virality_score": int(max(1, min(100, item.get("virality_score", 80)))),
            "hashtags": tags,
        })

    return select_non_overlapping_moments(snapped, num_clips=num_clips)
