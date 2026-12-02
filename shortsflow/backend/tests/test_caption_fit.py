"""Captions always fit inside the frame, and automatic renders never repeat the words in a title box."""
from pathlib import Path
import subprocess

import numpy as np
import pytest

from app.pipeline.audio import resolve_ffmpeg_binaries
from app.pipeline.captions import CAPTION_PRESETS, build_ass_subtitles, fit_caption_lines
from app.pipeline.render import _escape_ffmpeg_filter_path

LONG = ["PRE-NEW", "LAMBORGHINI", "AND", "I"], ["EVERYTHING", "INSIDE.", "WELCOME", "TO"], ["UNBELIEVABLY"]


def _words(groups):
    out, t = [], 0.0
    for group in groups:
        for w in group:
            out.append({"word": w, "start": t, "end": t + 0.3})
            t += 0.32
        t += 1.0  # a pause ends the caption group
    return out, t


def _render_widest_frames(tmp_path: Path, ass: str, size: tuple[int, int], times: list[float]) -> list[np.ndarray]:
    ffmpeg, _ = resolve_ffmpeg_binaries()
    path = tmp_path / "c.ass"
    path.write_text(ass, encoding="utf-8")
    frames = []
    for t in times:
        raw = subprocess.run(
            [ffmpeg, "-v", "error", "-f", "lavfi", "-i", f"color=c=0x404040:s={size[0]}x{size[1]}:d=30", "-ss", f"{t:.2f}",
             "-vf", f"ass='{_escape_ffmpeg_filter_path(path)}'", "-frames:v", "1", "-f", "rawvideo",
             "-pix_fmt", "gray", "-"],
            capture_output=True, check=True,
        ).stdout
        frames.append(np.frombuffer(raw, np.uint8).reshape(size[1], size[0]))
    return frames


@pytest.mark.parametrize("template", list(CAPTION_PRESETS))
@pytest.mark.parametrize("size", [(1080, 1920), (1080, 1080), (1920, 1080)])
def test_long_captions_stay_inside_the_frame(tmp_path, template, size):
    if template != "hormozi" and size != (1080, 1920):
        pytest.skip("other sizes are covered with one template")
    words, total = _words(LONG)
    play_y = round(1080 * size[1] / size[0])
    ass = build_ass_subtitles(words, 0, total, template=template, play_res_x=1080, play_res_y=play_y,
                              brand={"defaultTypeface": "Impact"} if template == "beast" else None)
    # Mid-word times of each group's widest moment (every word active once).
    times = [w["start"] + 0.15 for w in words]
    for frame in _render_widest_frames(tmp_path, ass, size, times):
        text_cols = np.where((np.abs(frame.astype(int) - 0x40) > 12).any(axis=0))[0]
        assert text_cols.size, "caption missing"
        edge = round(0.02 * size[0])
        assert text_cols.min() > edge and text_cols.max() < size[0] - edge, (text_cols.min(), text_cols.max())


def test_short_lines_stay_on_one_line_and_long_ones_split_evenly():
    assert fit_caption_lines(["SO", "TELL", "ME"], "DejaVu Sans", 76, 940) == ([[0, 1, 2]], 1.0)
    lines, scale = fit_caption_lines(list(LONG[0]), "DejaVu Sans", 76, 940, outline=6)
    assert len(lines) == 2 and scale > 0.95 and lines[1][0] in (1, 2)  # at most a hair smaller
    lines, scale = fit_caption_lines(["SUPERCALIFRAGILISTICEXPIALIDOCIOUS"], "DejaVu Sans", 76, 940)
    assert lines == [[0]] and 0.55 <= scale < 1.0


def test_automatic_renders_have_no_title_box_repeating_the_speech():
    words = [{"word": "Three", "start": 0.1, "end": 0.4}, {"word": "days", "start": 0.4, "end": 0.8}]
    ass = build_ass_subtitles(words, 0, 5, hook_title="THREE DAYS OF DRIVING FROM")
    assert "HookBanner" not in ass and "DRIVING" not in ass
