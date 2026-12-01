"""No video may show two sets of captions: the source's own are hidden whenever new ones are added."""
from pathlib import Path
import subprocess

import pytest

from app.pipeline import orchestrator
from app.pipeline.audio import resolve_ffmpeg_binaries
from app.pipeline.captions import detect_burned_caption_band
from app.pipeline.orchestrator import plan_caption_mask
from app.pipeline.render import _escape_ffmpeg_filter_path

LINES = ["So tell me,", "Pakistan has always been rich in music", "Who is he?", "What are you guys saying?",
         "I will meet them, text me", "This rapper works in a repair shop", "Are you talking about him?"]


def _video(out: Path, style: str, texts: list[str], size=(1920, 1080)) -> Path:
    """20s of plain mid-tone video (like sky or road) with subtitles in the given ASS style tail."""
    ffmpeg, _ = resolve_ffmpeg_binaries()
    ass = out.with_suffix(".ass")
    step = 20 / len(texts)
    events = "\n".join(
        f"Dialogue: 0,0:00:{i * step:05.2f},0:00:{(i + 1) * step:05.2f},S,,0,0,0,,{t}" for i, t in enumerate(texts)
    )
    ass.write_text(
        f"[Script Info]\nScriptType: v4.00+\nPlayResX: {size[0]}\nPlayResY: {size[1]}\n\n[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, "
        "Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, "
        f"MarginR, MarginV, Encoding\nStyle: S,Arial,{style},1\n\n[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n" + events + "\n",
        encoding="utf-8",
    )
    subprocess.run(
        [ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", f"color=c=0x8C3A3A:s={size[0]}x{size[1]}:r=10",
         "-t", "20", "-vf", f"ass='{_escape_ffmpeg_filter_path(ass)}'", "-c:v", "libx264", "-preset", "ultrafast",
         "-pix_fmt", "yuv420p", str(out)],
        capture_output=True, check=True,
    )
    return out


# size, colours, bold, ..., BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV
SOFT = "46,&H00FFFFFF,&H00FFFFFF,&H00000000,&H90000000,-1,0,0,0,100,100,0,0,1,0,1,{align},60,60,50"


@pytest.fixture(scope="module")
def soft(tmp_path_factory):
    return _video(tmp_path_factory.mktemp("soft") / "v.mp4", SOFT.format(align=2), LINES)


def test_small_captions_with_only_a_soft_shadow_are_found(soft):
    band = detect_burned_caption_band(soft, 0, 20)
    assert band is not None
    assert band[0] < 0.92 and band[1] > 0.955 and band[1] - band[0] < 0.15


def test_both_lines_of_two_line_captions_are_covered(tmp_path):
    texts = [t if i % 2 else t + chr(92) + "N" + LINES[-1 - i] for i, t in enumerate(LINES)]  # ASS line break
    one = detect_burned_caption_band(_video(tmp_path / "one.mp4", SOFT.format(align=2), LINES), 0, 20)
    two = detect_burned_caption_band(_video(tmp_path / "two.mp4", SOFT.format(align=2), texts), 0, 20)
    assert one and two and two[0] < one[0] - 0.03 and two[1] >= one[1] - 0.01


def test_portrait_video_captions_are_found(tmp_path):
    texts = ["So tell me", "Who is he", "Text me man", "What is this", "He works here", "Right now", "Let us go"]
    style = "80,&H00FFFFFF,&H00FFFFFF,&H00000000,&H90000000,-1,0,0,0,100,100,0,0,1,2,1,2,60,60,600"
    band = detect_burned_caption_band(_video(tmp_path / "p.mp4", style, texts, size=(1080, 1920)), 0, 20)
    assert band is not None and band[0] < 0.66 < band[1]


def test_a_corner_counter_is_not_mistaken_for_captions(tmp_path):
    style = "96,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,6,0,7,70,60,40"
    counters = [f"HOUR {n}" for n in (10, 11, 12, 13, 15, 77, 80)]
    assert detect_burned_caption_band(_video(tmp_path / "hour.mp4", style, counters), 0, 20) is None


def test_every_mode_that_adds_captions_hides_the_old_ones(soft):
    for mode in ("generate", "replace"):
        band, note = plan_caption_mask(soft, 0, 20, mode)
        assert band is not None and "Blurred the original captions" in note
    assert plan_caption_mask(soft, 0, 20, "original") == (None, None)  # keeps the old ones, adds none


def test_short_clips_look_at_the_footage_around_them(soft, monkeypatch):
    seen = []
    monkeypatch.setattr(orchestrator, "detect_burned_caption_band", lambda v, start, dur: seen.append((start, dur)))
    plan_caption_mask(soft, 100, 104, "replace")
    plan_caption_mask(soft, 2, 5, "replace")
    plan_caption_mask(soft, 10, 70, "replace")
    assert seen == [(87.0, 30.0), (0.0, 30.0), (10.0, 60.0)]


def test_detection_is_cached(soft, monkeypatch):
    first = detect_burned_caption_band(soft, 0, 20)
    monkeypatch.setattr("app.pipeline.captions.subprocess.run", lambda *a, **k: pytest.fail("decoded again"))
    assert detect_burned_caption_band(soft, 0, 20) == first


@pytest.mark.parametrize("mode,masked", [("generate", True), ("replace", True), ("original", False)])
def test_editor_preview_and_export_never_double_captions(mode, masked, monkeypatch, tmp_path):
    from fastapi.testclient import TestClient

    from app import main
    from app.database import SessionLocal, init_db
    from app.models import Clip, Job
    from test_editor_timeline import _color_video

    init_db()
    src = _color_video(tmp_path / "src.mp4")
    monkeypatch.setattr(orchestrator, "detect_burned_caption_band", lambda *a: (0.85, 0.95))
    masks = []
    real = main.build_reframe_filter
    monkeypatch.setattr(main, "build_reframe_filter", lambda *a, **k: (masks.append(k["mask_band"]), real(*a, **k))[1])
    with SessionLocal() as db:
        job = Job(title="t", source_type="local_path", source_input=str(src), video_path=str(src), duration_sec=6,
                  width=640, height=360, status="COMPLETED")
        db.add(job)
        db.commit()
        clip = Clip(job_id=job.id, rank=1, start_sec=0, end_sec=6, title="t", status="READY",
                    words=[{"word": "hi", "start": 0.5, "end": 1}])
        db.add(clip)
        db.commit()
        cid = clip.id
    with TestClient(main.app) as client:
        body = {"reframe_mode": "fit", "subtitle_mode": mode}
        assert client.post(f"/api/clips/{cid}/editor-preview", json=body).status_code == 200
        assert client.post(f"/api/clips/{cid}/export-studio", json={**body, "trim_end": 2}).status_code == 200
        off = {**body, "trim_end": 2, "burn_captions": False}
        assert client.post(f"/api/clips/{cid}/export-studio", json=off).status_code == 200
    expected = (0.85, 0.95) if masked else None
    assert masks == [expected, expected, None]  # with captions off, the source's own stay visible
