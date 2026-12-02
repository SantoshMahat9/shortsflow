from dataclasses import dataclass, replace
from functools import lru_cache
import logging
from pathlib import Path
import subprocess

import cv2
import numpy as np

from app.pipeline.audio import probe_video, resolve_ffmpeg_binaries

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class CaptionPreset:
    name: str
    font_name: str
    font_size: int
    primary_ass: str
    highlight_ass: str
    outline_ass: str
    back_ass: str
    border_style: int
    outline: int
    shadow: int
    bold: int
    uppercase: bool
    margin_v: int


# ASS color format is &HAABBGGRR
CAPTION_PRESETS: dict[str, CaptionPreset] = {
    "hormozi": CaptionPreset(
        name="Hormozi",
        font_name="DejaVu Sans",
        font_size=76,
        primary_ass="&H00FFFFFF",
        highlight_ass="&H0000EAFF",  # Bright yellow highlight
        outline_ass="&H00000000",
        back_ass="&H80000000",
        border_style=1,
        outline=6,
        shadow=3,
        bold=-1,
        uppercase=True,
        margin_v=360,
    ),
    "karaoke": CaptionPreset(
        name="Karaoke",
        font_name="DejaVu Sans",
        font_size=70,
        primary_ass="&H00D4D4D8",
        highlight_ass="&H00FF8BF5",  # Electric violet-pink sweep
        outline_ass="&H00121218",
        back_ass="&H80000000",
        border_style=1,
        outline=4,
        shadow=2,
        bold=-1,
        uppercase=False,
        margin_v=340,
    ),
    "beast": CaptionPreset(
        name="Beast",
        font_name="DejaVu Sans",
        font_size=82,
        primary_ass="&H00FFFFFF",
        highlight_ass="&H005EE84E",  # High-energy green pop
        outline_ass="&H00000000",
        back_ass="&H90000000",
        border_style=1,
        outline=7,
        shadow=4,
        bold=-1,
        uppercase=True,
        margin_v=380,
    ),
    "box": CaptionPreset(
        name="Box",
        font_name="DejaVu Sans",
        font_size=66,
        primary_ass="&H00FFFFFF",
        highlight_ass="&H003CE6FF",
        outline_ass="&H00000000",
        back_ass="&HC87C3AED",  # Pill box background
        border_style=3,
        outline=14,
        shadow=0,
        bold=-1,
        uppercase=False,
        margin_v=330,
    ),
    "clean": CaptionPreset(
        name="Clean",
        font_name="DejaVu Sans",
        font_size=58,
        primary_ass="&H00F4F4F6",
        highlight_ass="&H00FFFFFF",
        outline_ass="&H0018181B",
        back_ass="&H60000000",
        border_style=1,
        outline=3,
        shadow=1,
        bold=0,
        uppercase=False,
        margin_v=280,
    ),
}


# Brand Kit accent colours (UI swatches) as ASS &HAABBGGRR.
BRAND_ACCENT_ASS: dict[str, str] = {
    "yellow": "&H0015CCFA",   # #FACC15
    "emerald": "&H00A3DE4E",  # #4EDEA3
    "violet": "&H00FFBBD2",   # #D2BBFF
    "cyan": "&H00EED322",     # #22D3EE
    "pink": "&H009948EC",     # #EC4899
}


def apply_brand_kit(preset: CaptionPreset, brand: dict | None) -> CaptionPreset:
    """Return a copy of the caption preset with Brand Kit accent, text case and typeface applied."""
    if not brand:
        return preset
    changes: dict = {}
    accent = BRAND_ACCENT_ASS.get(str(brand.get("primaryAccent") or ""))
    if accent:
        changes["highlight_ass"] = accent
    case = brand.get("defaultTextCase")
    if case in ("uppercase", "title"):
        changes["uppercase"] = case == "uppercase"
    font = str(brand.get("defaultTypeface") or "").strip()
    if font:
        changes["font_name"] = font.replace(",", " ")  # a comma would break the ASS style line
    return replace(preset, **changes) if changes else preset


CAPTION_SIDE_MARGIN = 70  # MarginL/MarginR of the Caption style
_FONT_DIRS = [Path("C:/Windows/Fonts"), Path("/usr/share/fonts"), Path("/usr/local/share/fonts"),
              Path("/Library/Fonts"), Path.home() / ".fonts"]
# Bold faces of the fonts the app offers, since captions are rendered bold.
_FONT_FILES = {
    "dejavu sans": ["DejaVuSans-Bold.ttf"],
    "arial black": ["ariblk.ttf", "Arial Black.ttf"],
    "impact": ["impact.ttf", "Impact.ttf"],
    "segoe ui black": ["seguibl.ttf"],
    "bahnschrift": ["bahnschrift.ttf"],
    "verdana": ["verdanab.ttf", "Verdana Bold.ttf"],
    "trebuchet ms": ["trebucbd.ttf", "Trebuchet MS Bold.ttf"],
}


@lru_cache(maxsize=32)
def _caption_font(name: str, size: int):
    """The installed font file for a caption font (template font if unknown), or None to estimate widths."""
    try:
        from PIL import ImageFont
    except ImportError:
        return None
    for file_name in _FONT_FILES.get(name.lower(), []) + _FONT_FILES["dejavu sans"]:
        for folder in _FONT_DIRS:
            if not folder.is_dir():
                continue
            hit = folder / file_name
            if not hit.is_file():
                hit = next(folder.rglob(file_name), None)
            if hit is not None:
                try:
                    return ImageFont.truetype(str(hit), size)
                except OSError:
                    continue
    return None


def _text_width(text: str, font_name: str, size: int) -> float:
    font = _caption_font(font_name, size)
    if font is None:
        return 0.68 * size * len(text)  # wide bold caps; errs on the side of wrapping
    return float(font.getlength(text))


def fit_caption_lines(
    tokens: list[str], font_name: str, size: int, max_width: float, outline: int = 0, max_lines: int = 2
) -> tuple[list[list[int]], float]:
    """
    Fit caption words into the frame: one line if it fits, else the most even split over up to
    `max_lines` lines, then shrink the font if even that is too wide (e.g. one very long word).
    Leaves room for the outline and for the active word, which is drawn 10% larger.
    Returns (word indexes per line, font scale 0.55..1).
    """
    if not tokens:
        return [], 1.0
    widths = [_text_width(t, font_name, size) for t in tokens]
    space = _text_width(" ", font_name, size) or 0.3 * size
    budget = max(1.0, max_width - 2 * outline - 0.1 * max(widths))

    def line_width(a: int, b: int) -> float:
        return sum(widths[a:b]) + space * (b - a - 1)

    n = len(tokens)
    best: tuple[float, list[list[int]]] = (line_width(0, n), [list(range(n))])
    if best[0] > budget and n > 1 and max_lines > 1:
        for cut in range(1, n):  # two lines: pick the break that makes the longer line shortest
            widest = max(line_width(0, cut), line_width(cut, n))
            if widest < best[0]:
                best = (widest, [list(range(cut)), list(range(cut, n))])
    widest, lines = best
    scale = 1.0 if widest <= budget else max(0.55, budget / widest)
    return lines, scale


def _fmt_ass_time(sec: float) -> str:
    # Round to whole centiseconds first so 59.996s becomes 0:01:00.00, never the invalid 0:00:60.00.
    cs = int(round(max(0.0, float(sec)) * 100))
    hrs, rem = divmod(cs, 360000)
    mins, rem = divmod(rem, 6000)
    secs, cent = divmod(rem, 100)
    return f"{hrs}:{mins:02d}:{secs:02d}.{cent:02d}"


def _escape_ass(text: str) -> str:
    return text.replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}").replace("\n", " ")


def group_words_for_captions(words: list[dict], max_words: int = 4, max_gap_sec: float = 0.5) -> list[list[dict]]:
    """Group clip-relative words into punchy 1-4 word subtitle lines."""
    if not words:
        return []
    groups: list[list[dict]] = []
    cur: list[dict] = []
    for w in words:
        if cur and (len(cur) >= max_words or (float(w["start"]) - float(cur[-1]["end"])) > max_gap_sec):
            groups.append(cur)
            cur = []
        cur.append(w)
    if cur:
        groups.append(cur)
    return groups


def _caption_stroke_mask(frame_bgr: np.ndarray) -> np.ndarray:
    """
    Pixels that look like caption lettering: an edge with bright white/yellow fill on one side and a
    dark outline/shadow on the other. Scenery (white lines on grass, sky behind branches) has bright
    edges but rarely a near-black outline, which is what separates it from burned-in captions.
    """
    hsv = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2HSV)
    h_ch, s_ch, v_ch = hsv[:, :, 0], hsv[:, :, 1], hsv[:, :, 2]
    white = (v_ch > 185) & (s_ch < 70)
    yellow = (h_ch >= 18) & (h_ch <= 38) & (s_ch > 110) & (v_ch > 170)
    dark = v_ch < 60
    kernel = np.ones((3, 3), np.uint8)
    near_fill = cv2.dilate((white | yellow).astype(np.uint8), kernel) > 0
    near_dark = cv2.dilate(dark.astype(np.uint8), kernel) > 0
    edges = cv2.Canny(cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2GRAY), 90, 200) > 0
    return edges & near_fill & near_dark


def _longest_text_run(band_mask: np.ndarray, max_gap: int = 10) -> int:
    """Longest horizontal run of stroke-bearing columns, bridging letter/word gaps up to max_gap px."""
    cols = band_mask.any(axis=0)
    best = run = gap = 0
    for c in cols:
        if c:
            run += gap + 1 if run else 1
            gap = 0
        elif run:
            gap += 1
            if gap > max_gap:
                best = max(best, run)
                run = gap = 0
    return max(best, run)


def _centred_text_lines(frame_bgr: np.ndarray) -> list[tuple[int, int, int, int, int]]:
    """
    Horizontally centred lines of small bright letters, as (top, bottom, left, right, baseline) pixels.
    Finds individual letters (thin bright shapes of similar height on one baseline), so it also sees
    small captions with only a soft shadow, which the outline-based mask misses.
    """
    h, w = frame_bgr.shape[:2]
    hsv = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2HSV)
    gray = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2GRAY)
    hue, sat, val = hsv[..., 0], hsv[..., 1], hsv[..., 2]
    fill = ((val > 190) & (sat < 70)) | ((hue >= 18) & (hue <= 38) & (sat > 110) & (val > 170))
    # Top-hat keeps thin bright strokes and drops large bright areas (sky, walls, shirts).
    strokes = cv2.morphologyEx(gray, cv2.MORPH_TOPHAT, np.ones((13, 13), np.uint8)) > 50
    _, _, stats, _ = cv2.connectedComponentsWithStats((fill & strokes).astype(np.uint8), connectivity=8)
    glyphs = [
        (int(x), int(y), int(x + gw), int(y + gh))
        for x, y, gw, gh, area in stats[1:]
        if 0.011 * h <= gh <= 0.09 * h and gw <= 2.2 * gh and area >= max(8, 0.15 * gw * gh)
    ]
    glyphs.sort(key=lambda g: g[3])
    used: set[int] = set()
    lines: list[tuple[int, int, int, int, int]] = []
    for i, ref in enumerate(glyphs):
        if i in used:
            continue
        ref_h = ref[3] - ref[1]
        row = sorted(
            (j for j, g in enumerate(glyphs)
             # Letters stand on the baseline, or hang below it but start at a normal height (g, y, p).
             if j not in used and 0.55 <= (g[3] - g[1]) / ref_h <= 1.8
             and -0.2 * ref_h - 2 <= g[3] - ref[3] <= 0.5 * ref_h + 2
             and (abs(g[3] - ref[3]) <= max(2, 0.2 * ref_h) or g[1] <= ref[1] + 0.5 * ref_h)),
            key=lambda j: glyphs[j][0],
        )
        runs: list[list[int]] = [[]]
        for j in row:
            if runs[-1] and glyphs[j][0] - glyphs[runs[-1][-1]][2] > 1.3 * ref_h:
                runs.append([])
            runs[-1].append(j)
        for run in runs:
            if len(run) < 5:
                continue
            left, right = glyphs[run[0]][0], glyphs[run[-1]][2]
            if abs((left + right) / 2 - w / 2) > 0.04 * w:
                continue
            # Most letters must share the baseline; scattered bright specks do not.
            bottoms = sorted(glyphs[j][3] for j in run)
            baseline = bottoms[len(bottoms) // 3]
            if sum(abs(b - baseline) <= max(2, 0.2 * ref_h) for b in bottoms) < 0.6 * len(run):
                continue
            used.update(run)
            lines.append((min(glyphs[j][1] for j in run), bottoms[-1], left, right, baseline))
    return lines


def _band_from_text_lines(frames: np.ndarray) -> tuple[float, float] | None:
    """Caption band where centred text keeps returning on the same baseline with different wording."""
    n, h = frames.shape[:2]
    lines = [(f, *line) for f, frame in enumerate(frames) for line in _centred_text_lines(frame)]
    best: list[tuple[int, ...]] = []
    best_frames = 0
    for ref in lines:
        group = [x for x in lines if abs(x[5] - ref[5]) <= 0.012 * h]
        n_frames = len({x[0] for x in group})
        wordings = len({(x[3] // 8, x[4] // 8) for x in group})  # new text has a new left/right extent
        # One caption can stay up for several sampled frames, so only a fifth need new wording.
        if n_frames >= max(4, 0.25 * n) and wordings >= max(3, 0.2 * n_frames) and n_frames > best_frames:
            best, best_frames = group, n_frames
    if not best:
        return None
    top, bottom = min(x[1] for x in best), max(x[2] for x in best)
    line_h = sorted(x[2] - x[1] for x in best)[len(best) // 2]
    # Two-line captions: take in the lines directly above or below.
    for x in sorted(lines, key=lambda x: min(abs(x[2] - top), abs(x[1] - bottom))):
        if x[2] - x[1] <= 1.8 * line_h and x[1] <= bottom + 0.9 * line_h and x[2] >= top - 0.9 * line_h:
            if max(bottom, x[2]) - min(top, x[1]) <= 3.5 * line_h:
                top, bottom = min(top, x[1]), max(bottom, x[2])
    return top / h, bottom / h


def detect_burned_caption_band(
    video_path: Path,
    start_sec: float = 0.0,
    duration: float = 30.0,
    max_frames: int = 20,
) -> tuple[float, float] | None:
    """
    Locate burned-in captions in the source video, as a slightly padded (top, bottom) fraction of the
    frame height, or None. Results are cached: previews, re-renders and exports ask for the same clip.
    """
    try:
        mtime = video_path.stat().st_mtime_ns
    except OSError:
        return None
    return _detect_caption_band_cached(str(video_path), mtime, round(start_sec, 2), round(duration, 2), max_frames)


@lru_cache(maxsize=256)
def _detect_caption_band_cached(
    video: str, _mtime: int, start_sec: float, duration: float, max_frames: int
) -> tuple[float, float] | None:
    duration = max(1.0, duration)
    fps = min(2.0, max_frames / duration)
    try:
        info = probe_video(Path(video))
        scale = 960 / max(info.width, info.height)  # keep the shape, so portrait sources are not squashed
        fw, fh = (max(2, int(round(v * scale / 2)) * 2) for v in (info.width, info.height))
        ffmpeg_bin, _ = resolve_ffmpeg_binaries()
        proc = subprocess.run(
            [ffmpeg_bin, "-v", "error", "-ss", f"{max(0.0, start_sec):.3f}", "-i", video,
             "-t", f"{duration:.3f}", "-vf", f"fps={fps:.4f},scale={fw}:{fh}",
             "-frames:v", str(max_frames), "-f", "rawvideo", "-pix_fmt", "bgr24", "-"],
            capture_output=True, check=False,
        )
        raw = proc.stdout or b""
    except Exception as exc:
        logger.warning("Caption band detection failed (%s)", exc)
        return None
    n = len(raw) // (fw * fh * 3)
    if n < 3:
        return None
    frames = np.frombuffer(raw[: n * fw * fh * 3], dtype=np.uint8).reshape((n, fh, fw, 3))
    band = _band_from_text_lines(frames) or _band_from_outlined_text(frames)
    if band is None:
        return None
    pad = 0.025
    return max(0.0, band[0] - pad), min(1.0, band[1] + pad)


def _band_from_outlined_text(frames_full: np.ndarray) -> tuple[float, float] | None:
    """
    Fallback for big stylised captions whose letters touch. A band qualifies when, in the top 30% or
    bottom 45% of the frame:
    - many rows hold dense caption-like strokes (bright letters with dark outlines) in >=35% of frames, and
    - the lettering changes between sampled frames (captions move on; static scenery and logos do not), and
    - the strokes are centred and form one continuous line of text, not scattered bright objects.
    """
    w, h = 480, 270
    frames = np.stack([cv2.resize(f, (w, h), interpolation=cv2.INTER_AREA) for f in frames_full])
    n = len(frames)
    masks = np.stack([_caption_stroke_mask(f) for f in frames])  # (frames, rows, cols)
    active = (masks.sum(axis=2) / float(w)) > 0.04                # caption-dense rows per frame
    persistence = active.mean(axis=0)
    rows = persistence >= 0.35

    # Contiguous runs of caption rows (tolerating small gaps between text lines).
    bands: list[tuple[int, int]] = []
    y = 0
    while y < h:
        if not rows[y]:
            y += 1
            continue
        y0 = y
        gap = 0
        while y < h and gap <= 4:
            gap = 0 if rows[y] else gap + 1
            y += 1
        bands.append((y0, y - gap))

    best: tuple[float, int, int] | None = None
    for y0, y1 in bands:
        height = y1 - y0
        top_frac, bot_frac = y0 / h, y1 / h
        if not (bot_frac <= 0.30 or top_frac >= 0.55) or height < 0.02 * h or height > 0.30 * h:
            continue
        # Does the lettering inside the band actually change over time?
        band = masks[:, y0:y1, :]
        changes = 0
        for a, b in zip(band, band[1:]):
            union = np.logical_or(a, b).sum()
            if union and np.logical_xor(a, b).sum() / union > 0.35:
                changes += 1
        if changes / max(1, n - 1) < 0.25:
            continue
        # Captions read as a continuous line of letters in the frames where the band is active.
        active_frames = [f for f in range(n) if active[f, y0:y1].any()]
        # Captions sit in the middle; counters and logos ("HOUR 12" in a corner) do not.
        columns = band[active_frames].sum(axis=(0, 1))
        if not columns.any() or abs(float(np.average(np.arange(w), weights=columns)) / w - 0.5) > 0.12:
            continue
        runs = sorted(_longest_text_run(band[f]) for f in active_frames)
        if not runs or runs[len(runs) // 2] < 0.15 * w:
            continue
        score = float(persistence[y0:y1].mean()) * height
        if best is None or score > best[0]:
            best = (score, y0, y1)
    if best is None:
        return None
    _, y0, y1 = best
    return y0 / h, y1 / h


def detect_hardcoded_subtitles(video_path: Path, start_sec: float = 0.0, duration: float = 30.0) -> tuple[bool, float]:
    """Backwards-compatible wrapper: (has_burned_captions, band_height_fraction)."""
    band = detect_burned_caption_band(video_path, start_sec, duration)
    return (band is not None, round(band[1] - band[0], 3) if band else 0.0)


def build_ass_subtitles(
    words: list[dict],
    clip_start_sec: float,
    clip_end_sec: float,
    hook_title: str = "",
    template: str = "hormozi",
    subtitle_mode: str = "generate",
    include_hook_banner: bool = False,
    play_res_x: int = 1080,
    play_res_y: int = 1920,
    brand: dict | None = None,
) -> str:
    """
    Generate an ASS subtitle file with a single source of truth:
    1) MODE 1 ('original'): If original captions exist and mode is 'original', returns empty (no duplicate text).
    2) MODE 2 ('replace'): Generates clean captions (will be rendered over a safe-zone mask if needed).
    3) MODE 3 ('generate'): Generates clean captions using the selected preset.

    When include_hook_banner is False, the top title banner is excluded so ONLY
    the single, clean word-by-word subtitle track is generated (removing the black/white double banner).
    """
    watermark = ""
    if brand and brand.get("watermarkEnabled"):
        watermark = " ".join(str(brand.get("watermarkText") or "").split())[:60]

    if subtitle_mode == "original" and not watermark:
        return ""

    preset = apply_brand_kit(CAPTION_PRESETS.get(template, CAPTION_PRESETS["hormozi"]), brand)

    clean_hook = (hook_title or "").strip()
    has_banner = bool(include_hook_banner and clean_hook)

    styles = [
        f"Style: Caption,{preset.font_name},{preset.font_size},{preset.primary_ass},{preset.highlight_ass},"
        f"{preset.outline_ass},{preset.back_ass},{preset.bold},0,0,0,100,100,0,0,{preset.border_style},"
        f"{preset.outline},{preset.shadow},2,70,70,{preset.margin_v},1"
    ]

    if watermark:
        margin = int((brand or {}).get("safeZoneMarginPx") or 64)
        styles.append(
            f"Style: Watermark,{preset.font_name},34,&H40FFFFFF,&H40FFFFFF,&H80000000,&H00000000,"
            f"-1,0,0,0,100,100,0,0,1,2,0,9,{margin},{margin},{margin},1"
        )

    if has_banner:
        styles.append(
            f"Style: HookBanner,{preset.font_name},64,&H00FFFFFF,&H00FFFFFF,&H00000000,&HC87C3AED,"
            f"-1,0,0,0,100,100,0,0,3,18,0,8,70,70,220,1"
        )

    header = "\n".join([
        "[Script Info]",
        "ScriptType: v4.00+",
        f"PlayResX: {play_res_x}",
        f"PlayResY: {play_res_y}",
        "WrapStyle: 2",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, "
        "Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, "
        "Alignment, MarginL, MarginR, MarginV, Encoding",
        *styles,
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ])

    events: list[str] = []

    if watermark:
        # Top-right brand handle for the whole clip (alignment 9), inside the safe-zone margin.
        events.append(
            f"Dialogue: 2,{_fmt_ass_time(0.0)},{_fmt_ass_time(max(0.5, clip_end_sec - clip_start_sec))},"
            f"Watermark,,0,0,0,,{_escape_ass(watermark)}"
        )
    if subtitle_mode == "original":
        # Keep the source's own captions: only the watermark is burned in.
        return header + "\n" + "\n".join(events) + "\n"

    max_width = play_res_x - 2 * CAPTION_SIDE_MARGIN

    # Optional top hook banner (wrapped and shrunk like captions, so it never runs off the frame)
    if has_banner:
        hook_dur = min(3.0, max(1.0, clip_end_sec - clip_start_sec))
        hook_words = (clean_hook.upper() if preset.uppercase else clean_hook).split()
        lines, scale = fit_caption_lines(hook_words, preset.font_name, 64, max_width, outline=18)
        size_tag = f"\\fscx{round(100 * scale)}\\fscy{round(100 * scale)}" if scale < 1 else ""
        hook_text = "\\N".join(" ".join(_escape_ass(hook_words[i]) for i in line) for line in lines)
        events.append(
            f"Dialogue: 1,{_fmt_ass_time(0.0)},{_fmt_ass_time(hook_dur)},HookBanner,,0,0,0,,"
            f"{{\\fad(120,180){size_tag}}}{hook_text}"
        )

    # Filter & normalize words relative to clip start
    rel_words = [
        {
            "word": str(w["word"]).strip(),
            "start": max(0.0, float(w["start"]) - clip_start_sec),
            "end": max(0.05, float(w["end"]) - clip_start_sec),
            "color": BRAND_ACCENT_ASS.get(str(w.get("highlight") or "")),  # keyword colour picked in the editor
        }
        for w in words
        if float(w["end"]) > clip_start_sec and float(w["start"]) < clip_end_sec and str(w.get("word", "")).strip()
    ]

    for grp in group_words_for_captions(rel_words):
        texts = [tok["word"].upper() if preset.uppercase else tok["word"] for tok in grp]
        lines, scale = fit_caption_lines(texts, preset.font_name, preset.font_size, max_width, outline=preset.outline)
        pct = round(100 * scale)
        base = f"\\fscx{pct}\\fscy{pct}" if pct < 100 else ""
        big = f"\\fscx{round(110 * scale)}\\fscy{round(110 * scale)}"
        for active_idx, active_w in enumerate(grp):
            ev_start = active_w["start"]
            ev_end = grp[active_idx + 1]["start"] if active_idx + 1 < len(grp) else active_w["end"]
            ev_end = max(ev_start + 0.06, ev_end)

            styled_tokens: list[str] = []
            reset = f"{{\\rCaption{base}}}"  # \\r also resets the scale, so put it back
            for idx, tok in enumerate(grp):
                txt = _escape_ass(texts[idx])
                if idx == active_idx:
                    color = tok["color"] or preset.highlight_ass
                    styled_tokens.append(f"{{\\c{color}{big}}}{txt}{reset}")
                elif tok["color"]:
                    styled_tokens.append(f"{{\\c{tok['color']}}}{txt}{reset}")
                else:
                    styled_tokens.append(txt)

            line_text = (f"{{{base}}}" if base else "") + "\\N".join(
                " ".join(styled_tokens[i] for i in line) for line in lines
            )
            events.append(
                f"Dialogue: 0,{_fmt_ass_time(ev_start)},{_fmt_ass_time(ev_end)},Caption,,0,0,0,,{line_text}"
            )

    return header + "\n" + "\n".join(events) + "\n"
