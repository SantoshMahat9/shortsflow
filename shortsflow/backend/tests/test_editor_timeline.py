"""Editor: saving must not move clips, and trims/cuts must edit video, audio and captions together."""
from pathlib import Path
import subprocess

import cv2
from fastapi.testclient import TestClient
import numpy as np
import pytest

from app.database import SessionLocal, init_db
from app.main import app
from app.models import Clip, Job
from app.pipeline.audio import resolve_ffmpeg_binaries
from app.pipeline.captions import BRAND_ACCENT_ASS, build_ass_subtitles
from app.pipeline.render import render_studio_clip
from app.pipeline.timeline import build_keep_ranges, map_time, remap_words, total_duration


def _color_video(path: Path) -> Path:
    """6s video: 2s red (440 Hz), 2s green (silent), 2s blue (880 Hz)."""
    ffmpeg, _ = resolve_ffmpeg_binaries()
    args = [ffmpeg, "-y"]
    for c in ("red", "green", "blue"):
        args += ["-f", "lavfi", "-i", f"color=c={c}:s=640x360:r=30:d=2"]
    for expr in ("0.5*sin(2*PI*440*t)", "0", "0.5*sin(2*PI*880*t)"):
        args += ["-f", "lavfi", "-i", f"aevalsrc={expr}:s=44100:d=2"]
    args += ["-filter_complex", "[0:v][3:a][1:v][4:a][2:v][5:a]concat=n=3:v=1:a=1[v][a]",
             "-map", "[v]", "-map", "[a]", "-pix_fmt", "yuv420p", str(path)]
    subprocess.run(args, check=True, capture_output=True)
    return path


def _dominant(path: Path, t: float) -> str:
    cap = cv2.VideoCapture(str(path))
    cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
    ok, frame = cap.read()
    cap.release()
    assert ok
    return ("blue", "green", "red")[int(np.argmax(frame.reshape(-1, 3).mean(axis=0)))]


def _rms(path: Path, start: float, dur: float) -> float:
    ffmpeg, _ = resolve_ffmpeg_binaries()
    raw = subprocess.run([ffmpeg, "-v", "error", "-ss", str(start), "-t", str(dur), "-i", str(path),
                          "-ac", "1", "-f", "s16le", "-"], capture_output=True, check=True).stdout
    return float(np.sqrt(np.mean((np.frombuffer(raw, np.int16) / 32768.0) ** 2)))


def test_keep_ranges_merge_clip_and_drop_slivers():
    assert build_keep_ranges(10) == [(0.0, 10)]
    assert build_keep_ranges(10, 1, 9, [(3, 4), (3.5, 5), (8, 20)]) == [(1.0, 3), (5, 8)]
    assert build_keep_ranges(10, cuts=[(2, 4), (4.05, 6)]) == [(0.0, 2), (6, 10)]
    assert build_keep_ranges(10, cuts=[(0, 10)]) == []


def test_times_and_words_move_onto_the_edited_timeline():
    keeps = build_keep_ranges(10, 1, 9, [(3, 5)])
    assert total_duration(keeps) == pytest.approx(6)
    assert [map_time(t, keeps) for t in (0, 1, 2, 4, 5, 9, 10)] == pytest.approx([0, 0, 1, 2, 2, 6, 6])
    words = [{"word": w, "start": s, "end": s + 0.4} for w, s in (("gone", 0.2), ("a", 2), ("cut", 4), ("b", 6))]
    assert [(w["word"], round(w["start"], 2)) for w in remap_words(words, keeps)] == [("a", 1), ("b", 3)]


@pytest.mark.parametrize("sfx", [[], [{"type": "pop", "time": 0.5}, {"type": "boom", "time": 3.0}]])
def test_cut_removes_the_middle_from_video_and_audio(tmp_path: Path, sfx: list[dict]):
    src = _color_video(tmp_path / "src.mp4")
    out, _, meta = render_studio_clip(
        source_video=src, clip_start_sec=0, clip_end_sec=6, trim_start=0, trim_end=6,
        crop_filter="scale=1080:1920", ass_content="", output_mp4=tmp_path / "o.mp4",
        thumb_jpg=tmp_path / "o.jpg", work_dir=tmp_path / "w", clip_id="c", cuts=[(2, 4)], sfx_markers=sfx,
    )
    assert meta["duration"] == pytest.approx(4, abs=0.15)
    assert _dominant(out, 1.0) == "red"
    assert _dominant(out, 2.3) == "blue"  # green is gone
    assert _rms(out, 1.0, 0.6) > 0.1 and _rms(out, 2.2, 1.0) > 0.1  # and so is its silence


def test_word_highlight_colour_is_burned_in():
    words = [{"word": "big", "start": 0, "end": 0.5, "highlight": "pink"}, {"word": "win", "start": 0.5, "end": 1}]
    lines = [x for x in build_ass_subtitles(words, 0, 2).splitlines() if x.startswith("Dialogue: 0")]
    assert all(BRAND_ACCENT_ASS["pink"] in x for x in lines)


@pytest.fixture
def clip_id(tmp_path: Path):
    init_db()
    db = SessionLocal()
    src = _color_video(tmp_path / "src.mp4")
    job = Job(title="t", source_type="local_path", source_input=str(src), video_path=str(src),
              duration_sec=6, width=640, height=360, status="COMPLETED")
    db.add(job)
    db.commit()
    clip = Clip(job_id=job.id, rank=1, start_sec=1.0, end_sec=6.0, virality_score=1, hook_title="h", title="t",
                description="", hashtags=[], reason="", caption_template="hormozi", status="READY",
                words=[{"word": "early", "start": 1.2, "end": 1.6}, {"word": "late", "start": 4.5, "end": 4.9}])
    db.add(clip)
    db.commit()
    cid = clip.id
    yield cid
    db.delete(db.get(Clip, cid))
    db.delete(job)
    db.commit()
    db.close()


def test_saving_edits_keeps_the_clip_position(clip_id: str):
    with TestClient(app) as client:
        body = {"editor_state": {"cuts": [{"start": 1, "end": 2}]}, "trim_start": 0.5, "trim_end": 4}
        saved = client.put(f"/api/clips/{clip_id}/editor-state", json=body).json()
    assert (saved["start_sec"], saved["end_sec"]) == (1.0, 6.0)
    assert saved["editor_state"] == {"cuts": [{"start": 1, "end": 2}], "trim_start": 0.5, "trim_end": 4}


def test_trimmed_export_captions_start_with_the_trimmed_part(clip_id: str):
    from app.config import get_settings

    with TestClient(app) as client:
        res = client.post(f"/api/clips/{clip_id}/export-studio", json={
            "trim_start": 3.0, "reframe_mode": "fit", "caption_style": {"defaultTextCase": "title"}})
        assert res.status_code == 200, res.text
        assert res.json()["duration"] == pytest.approx(2, abs=0.15)
        ass = next((get_settings().storage_root / "work").rglob(f"{clip_id}_studio.ass")).read_text(encoding="utf-8")
        assert "late" in ass and "early" not in ass.lower()
        assert "0:00:00.50" in ass  # spoken 3.5s into the clip, 0.5s into the export

        empty = client.post(f"/api/clips/{clip_id}/export-studio", json={"cuts": [{"start": 0, "end": 99}]})
        assert empty.status_code == 400 and "cut" in empty.json()["detail"]


def test_editor_preview_is_full_length_and_cached(clip_id: str):
    with TestClient(app) as client:
        first = client.post(f"/api/clips/{clip_id}/editor-preview", json={"reframe_mode": "fit"})
        assert first.status_code == 200, first.text
        assert first.json()["duration"] == 5.0
        media = client.get(first.json()["video_url"])
        assert media.status_code == 200 and len(media.content) > 5000
        again = client.post(f"/api/clips/{clip_id}/editor-preview", json={"reframe_mode": "fit"})
        assert again.json()["video_url"] == first.json()["video_url"]


def test_scheduling_without_youtube_says_it_will_not_post_yet(clip_id: str):
    with TestClient(app) as client:
        res = client.post(f"/api/clips/{clip_id}/schedule", json={"mode": "schedule", "scheduled_at": "2030-01-01T10:00:00Z"})
    assert res.json()["publish_status"] == "SCHEDULED"
    assert "not connected" in res.json()["publish_error"]
