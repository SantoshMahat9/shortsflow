"""Editor timeline maths: turn trims and cuts into kept ranges and move times onto the edited timeline."""

Range = tuple[float, float]

MIN_KEEP_SEC = 0.1  # slivers shorter than this between two cuts are dropped (they would only flash)


def build_keep_ranges(
    clip_dur: float,
    trim_start: float | None = None,
    trim_end: float | None = None,
    cuts: list[Range] | None = None,
) -> list[Range]:
    """Ranges of the clip (seconds from the clip start) that survive the trim and cuts. May be empty."""
    lo = max(0.0, float(trim_start or 0.0))
    hi = min(clip_dur, float(trim_end)) if trim_end is not None else clip_dur
    if hi <= lo:
        lo, hi = 0.0, clip_dur
    keeps: list[Range] = []
    cursor = lo
    for start, end in sorted(cuts or []):
        start, end = max(lo, start), min(hi, end)
        if end <= start:
            continue
        if start > cursor:
            keeps.append((cursor, start))
        cursor = max(cursor, end)
    if cursor < hi:
        keeps.append((cursor, hi))
    return [(round(a, 3), round(b, 3)) for a, b in keeps if b - a >= MIN_KEEP_SEC]


def total_duration(keeps: list[Range]) -> float:
    return sum(b - a for a, b in keeps)


def is_kept(t: float, keeps: list[Range]) -> bool:
    return any(a <= t < b for a, b in keeps)


def map_time(t: float, keeps: list[Range]) -> float:
    """Clip time -> edited-video time. A time inside a cut lands on the join."""
    out = 0.0
    for a, b in keeps:
        if t < a:
            break
        out += min(t, b) - a
    return out


def remap_words(words: list[dict], keeps: list[Range]) -> list[dict]:
    """Drop words spoken inside cuts (by midpoint) and move the rest (clip-relative) onto the edited timeline."""
    out = []
    for w in words:
        start, end = float(w["start"]), float(w["end"])
        if is_kept((start + end) / 2, keeps):
            out.append({**w, "start": map_time(start, keeps), "end": map_time(end, keeps)})
    return out
