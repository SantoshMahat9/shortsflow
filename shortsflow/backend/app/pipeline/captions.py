from dataclasses import dataclass, replace
import logging
from pathlib import Path
import subprocess

import cv2
import numpy as np

from app.pipeline.audio import resolve_ffmpeg_binaries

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


def detect_hardcoded_subtitles(video_path: Path, start_sec: float = 0.0, duration: float = 30.0) -> tuple[bool, float]:
    """
    Detects if the source video has burned-in subtitles by sampling frames in the bottom 25% region
    and computing horizontal edge gradient density and stroke variance.
    Returns (has_subtitles, confidence).
    """
    try:
        ffmpeg_bin, _ = resolve_ffmpeg_binaries()
        w, h = 320, 180
        frame_bytes = w * h * 3
        cmd = [
            ffmpeg_bin,
            "-ss", f"{max(0.0, start_sec):.3f}",
            "-i", str(video_path),
            "-t", f"{min(duration, 15.0):.3f}",
            "-vf", f"fps=1.0,scale={w}:{h}",
            "-f", "rawvideo",
            "-pix_fmt", "bgr24",
            "-v", "error",
            "-",
        ]
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        densities: list[float] = []
        while True:
            buf = proc.stdout.read(frame_bytes)
            if len(buf) < frame_bytes:
                break
            frame = np.frombuffer(buf, dtype=np.uint8).reshape((h, w, 3))
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            # Inspect bottom 22% of frame
            bot = gray[int(h * 0.78):, :]
            edges = cv2.Canny(bot, 100, 200)
            density = float(edges.sum()) / float(bot.size * 255)
            densities.append(density)
        proc.stdout.close()
        proc.wait()

        if not densities:
            return False, 0.0

        # Subtitles typically exhibit high edge density (>0.035) sustained across frames
        avg_density = sum(densities) / len(densities)
        has_sub = avg_density > 0.038
        return has_sub, round(min(1.0, avg_density / 0.04), 2)
    except Exception as exc:
        logger.debug("Subtitle detection error (%s)", exc)
        return False, 0.0


def build_ass_subtitles(
    words: list[dict],
    clip_start_sec: float,
    clip_end_sec: float,
    hook_title: str = "",
    template: str = "hormozi",
    subtitle_mode: str = "generate",
    include_hook_banner: bool = True,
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

    # Optional top hook banner
    if has_banner:
        hook_dur = min(3.0, max(1.0, clip_end_sec - clip_start_sec))
        hook_text = _escape_ass(clean_hook.upper() if preset.uppercase else clean_hook)
        events.append(
            f"Dialogue: 1,{_fmt_ass_time(0.0)},{_fmt_ass_time(hook_dur)},HookBanner,,0,0,0,,{{\\fad(120,180)}}{hook_text}"
        )

    # Filter & normalize words relative to clip start
    rel_words = [
        {
            "word": str(w["word"]).strip(),
            "start": max(0.0, float(w["start"]) - clip_start_sec),
            "end": max(0.05, float(w["end"]) - clip_start_sec),
        }
        for w in words
        if float(w["end"]) > clip_start_sec and float(w["start"]) < clip_end_sec and str(w.get("word", "")).strip()
    ]

    for grp in group_words_for_captions(rel_words):
        for active_idx, active_w in enumerate(grp):
            ev_start = active_w["start"]
            ev_end = grp[active_idx + 1]["start"] if active_idx + 1 < len(grp) else active_w["end"]
            ev_end = max(ev_start + 0.06, ev_end)

            styled_tokens: list[str] = []
            for idx, tok in enumerate(grp):
                txt = _escape_ass(tok["word"].upper() if preset.uppercase else tok["word"])
                if idx == active_idx:
                    styled_tokens.append(f"{{\\c{preset.highlight_ass}\\fscx110\\fscy110}}{txt}{{\\rCaption}}")
                else:
                    styled_tokens.append(txt)

            line_text = " ".join(styled_tokens)
            events.append(
                f"Dialogue: 0,{_fmt_ass_time(ev_start)},{_fmt_ass_time(ev_end)},Caption,,0,0,0,,{line_text}"
            )

    return header + "\n" + "\n".join(events) + "\n"
