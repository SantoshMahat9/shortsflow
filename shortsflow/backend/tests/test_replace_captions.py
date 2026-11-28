"""'Replace captions' mode: find burned-in captions in the source, blur them, add new captions."""
from pathlib import Path
import subprocess

import cv2
import numpy as np
import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import Settings
from app.database import init_db
from app.models import Clip, Job
from app.pipeline.audio import resolve_ffmpeg_binaries
from app.pipeline.captions import detect_burned_caption_band
from app.pipeline.crop import build_caption_mask_filter, build_ffmpeg_crop_filter
from app.pipeline.orchestrator import rerender_clip_with_template
from app.pipeline.render import _escape_ffmpeg_filter_path

LINES = ["THIS IS HOW I STARTED", "my first business failed", "then everything changed",
         "WATCH UNTIL THE END", "the secret is simple", "and nobody tells you"]


def _ass(alignment: int, margin: int) -> str:
    events = "\n".join(
        f"Dialogue: 0,0:00:{i * 2:02d}.00,0:00:{i * 2 + 2:02d}.00,S,,0,0,0,,{t}" for i, t in enumerate(LINES)
    )
    return (
        "[Script Info]\nScriptType: v4.00+\nPlayResX: 1920\nPlayResY: 1080\n\n[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, "
        "Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, "
        "MarginL, MarginR, MarginV, Encoding\n"
        f"Style: S,DejaVu Sans,64,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,4,0,"
        f"{alignment},40,40,{margin},1\n\n[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n" + events + "\n"
    )


def _video(out: Path, captions: str | None) -> Path:
    ffmpeg, _ = resolve_ffmpeg_binaries()
    vf = "null"
    if captions:
        ass = out.with_suffix(".ass")
        ass.write_text(captions, encoding="utf-8")
        vf = f"ass='{_escape_ffmpeg_filter_path(ass)}'"
    subprocess.run(
        [ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=10",
         "-f", "lavfi", "-i", "sine=duration=12", "-t", "12", "-vf", vf,
         "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(out)],
        capture_output=True, check=True,
    )
    return out


@pytest.fixture(scope="module")
def media(tmp_path_factory):
    d = tmp_path_factory.mktemp("captions")
    return {
        "bottom": _video(d / "bottom.mp4", _ass(2, 70)),
        "top": _video(d / "top.mp4", _ass(8, 40)),
        "none": _video(d / "none.mp4", None),
    }


def test_detects_bottom_captions_top_banner_and_nothing(media):
    bottom = detect_burned_caption_band(media["bottom"], 0, 12)
    top = detect_burned_caption_band(media["top"], 0, 12)
    assert bottom is not None and bottom[0] <= 0.9 <= bottom[1]
    assert top is not None and top[0] <= 0.07 <= top[1]
    assert detect_burned_caption_band(media["none"], 0, 12) is None


def test_mask_filter_blurs_only_the_band(media, tmp_path):
    ffmpeg, _ = resolve_ffmpeg_binaries()
    band = detect_burned_caption_band(media["bottom"], 0, 12)
    vf = f"{build_caption_mask_filter(1080, band)}[cm_out];[cm_out]null"

    def frame(filter_: str) -> np.ndarray:
        png = tmp_path / f"f{abs(hash(filter_))}.png"
        subprocess.run([ffmpeg, "-v", "error", "-y", "-ss", "3", "-i", str(media["bottom"]), "-frames:v", "1",
                        "-vf", filter_, str(png)], capture_output=True, check=True)
        return cv2.cvtColor(cv2.imread(str(png)), cv2.COLOR_BGR2GRAY)

    raw, masked = frame("null"), frame(vf)
    y0, y1 = int(band[0] * 1080), int(band[1] * 1080)
    sharp = lambda img: float(cv2.Laplacian(img, cv2.CV_64F).var())  # noqa: E731
    assert sharp(masked[y0 + 8:y1 - 8]) < 0.2 * sharp(raw[y0 + 8:y1 - 8])  # caption text is blurred away
    assert np.abs(masked[: y0 - 8].astype(int) - raw[: y0 - 8].astype(int)).mean() < 1.0  # rest untouched


def test_mask_chains_before_every_layout(media, tmp_path):
    ffmpeg, _ = resolve_ffmpeg_binaries()
    mask = build_caption_mask_filter(1080, (0.85, 0.96))
    for mode in ("single", "split", "fit"):
        crop = build_ffmpeg_crop_filter(1920, 1080, [(0.0, 0.4), (1.0, 0.5)], reframe_mode=mode)
        proc = subprocess.run(
            [ffmpeg, "-v", "error", "-i", str(media["none"]), "-t", "1",
             "-vf", f"{mask}[cm_out];[cm_out]{crop}", "-f", "null", "-"],
            capture_output=True, text=True,
        )
        assert proc.returncode == 0, (mode, proc.stderr[-300:])


def test_rerender_in_replace_mode_reports_what_happened(media, tmp_path):
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    init_db(engine)
    settings = Settings(STORAGE_DIR=str(tmp_path), WATCH_DIR=str(tmp_path / "w"))
    with sessionmaker(bind=engine)() as db:
        for key in ("bottom", "none"):
            job = Job(id=f"j-{key}", title=key, source_type="local_path", video_path=str(media[key]),
                      width=1920, height=1080, subtitle_mode="replace")
            clip = Clip(id=f"c-{key}", job_id=job.id, start_sec=0.0, end_sec=6.0, title=key,
                        words=[{"word": "new", "start": 0.5, "end": 1.0}])
            db.add_all([job, clip])
            db.commit()
            out = rerender_clip_with_template(db, settings, clip, job, subtitle_mode="replace")
            assert out.status == "READY" and (tmp_path / out.video_path).exists()
            if key == "bottom":
                assert "Blurred the original captions (bottom" in out.render_note
            else:
                assert "No burned-in captions" in out.render_note


def test_existing_database_gets_caption_mode_columns(tmp_path):
    engine = create_engine(f"sqlite:///{(tmp_path / 'old.db').as_posix()}")
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE jobs (id VARCHAR(36) PRIMARY KEY, title VARCHAR(255))"))
        conn.execute(text("CREATE TABLE clips (id VARCHAR(36) PRIMARY KEY, job_id VARCHAR(36))"))
    init_db(engine)
    with engine.begin() as conn:
        assert "subtitle_mode" in {r[1] for r in conn.execute(text("PRAGMA table_info(jobs)"))}
        assert "render_note" in {r[1] for r in conn.execute(text("PRAGMA table_info(clips)"))}
