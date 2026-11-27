from dataclasses import dataclass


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


def _fmt_ass_time(sec: float) -> str:
    sec = max(0.0, float(sec))
    hrs = int(sec // 3600)
    mins = int((sec % 3600) // 60)
    secs = sec % 60.0
    return f"{hrs}:{mins:02d}:{secs:05.2f}"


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


def build_ass_subtitles(
    words: list[dict],
    clip_start_sec: float,
    clip_end_sec: float,
    hook_title: str = "",
    template: str = "hormozi",
    play_res_x: int = 1080,
    play_res_y: int = 1920,
) -> str:
    """
    Generate an ASS subtitle file with:
    1) A 3-second top Hook Title banner (when hook_title is provided).
    2) Word-by-word active color highlight across the 5 ShortsFlow templates.
    """
    preset = CAPTION_PRESETS.get(template, CAPTION_PRESETS["hormozi"])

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
        f"Style: Caption,{preset.font_name},{preset.font_size},{preset.primary_ass},{preset.highlight_ass},"
        f"{preset.outline_ass},{preset.back_ass},{preset.bold},0,0,0,100,100,0,0,{preset.border_style},"
        f"{preset.outline},{preset.shadow},2,60,60,{preset.margin_v},1",
        f"Style: HookBanner,{preset.font_name},64,&H00FFFFFF,&H00FFFFFF,&H00000000,&HC87C3AED,"
        f"-1,0,0,0,100,100,0,0,3,18,0,8,70,70,220,1",
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ])

    events: list[str] = []

    # 3-second hook title at top of frame
    clean_hook = (hook_title or "").strip()
    if clean_hook:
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
