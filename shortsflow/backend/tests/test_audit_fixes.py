"""Regression tests for the issues found in the Nov 2026 project audit."""
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import subprocess
from unittest.mock import patch

from fastapi import HTTPException
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import Settings
from app.database import init_db
from app.main import _oauth_states, serve_media, youtube_oauth_callback
from app.models import Clip, Job, YouTubeToken
from app.pipeline.audio import resolve_ffmpeg_binaries
from app.pipeline.captions import _fmt_ass_time, build_ass_subtitles
from app.pipeline.crop import build_ffmpeg_crop_filter
from app.pipeline.render import _resolve_broll_path, output_dimensions, render_studio_clip
from app.services.youtube import publish_due_clips


def _session(tmp_path):
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    init_db(engine)
    settings = Settings(DATABASE_URL="sqlite:///:memory:", STORAGE_DIR=str(tmp_path), WATCH_DIR=str(tmp_path / "watch"))
    return sessionmaker(bind=engine), settings


def _probe(path: Path) -> tuple[int, int]:
    _, ffprobe = resolve_ffmpeg_binaries()
    out = subprocess.run(
        [ffprobe, "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", str(path)],
        capture_output=True, text=True, check=True,
    ).stdout
    s = json.loads(out)["streams"][0]
    return int(s["width"]), int(s["height"])


@pytest.fixture(scope="module")
def sample_video(tmp_path_factory) -> Path:
    """3-second 1920x1080 test pattern with a sine audio track."""
    ffmpeg, _ = resolve_ffmpeg_binaries()
    out = tmp_path_factory.mktemp("media") / "src.mp4"
    subprocess.run(
        [ffmpeg, "-y", "-f", "lavfi", "-i", "testsrc=size=1920x1080:rate=30:duration=3",
         "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
         "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(out)],
        capture_output=True, check=True,
    )
    return out


# --- captions -----------------------------------------------------------------

def test_ass_time_never_emits_60_seconds():
    assert _fmt_ass_time(59.996) == "0:01:00.00"
    assert _fmt_ass_time(3599.999) == "1:00:00.00"
    assert _fmt_ass_time(61.234) == "0:01:01.23"
    assert _fmt_ass_time(-1) == "0:00:00.00"


def test_ass_play_res_follows_square_output():
    ass = build_ass_subtitles(
        words=[{"word": "hi", "start": 0.0, "end": 0.5}], clip_start_sec=0.0, clip_end_sec=2.0,
        play_res_x=1080, play_res_y=1080,
    )
    assert "PlayResY: 1080" in ass


# --- reframing filters actually run through FFmpeg ----------------------------

@pytest.mark.parametrize("mode", ["split", "fit", "single"])
def test_reframe_filters_render_vertical_video(mode, sample_video, tmp_path):
    ffmpeg, _ = resolve_ffmpeg_binaries()
    vf = build_ffmpeg_crop_filter(1920, 1080, [(0.0, 0.3), (2.0, 0.6)], reframe_mode=mode)
    out = tmp_path / f"{mode}.mp4"
    proc = subprocess.run(
        [ffmpeg, "-y", "-i", str(sample_video), "-t", "1", "-vf", vf, "-c:v", "libx264", "-preset", "ultrafast", str(out)],
        capture_output=True, text=True,
    )
    assert proc.returncode == 0, proc.stderr[-500:]
    assert _probe(out) == (1080, 1920)


@pytest.mark.parametrize("aspect,expected", [("1:1", (1080, 1080)), ("16:9", (1920, 1080)), ("9:16", (1080, 1920))])
def test_studio_export_keeps_requested_aspect(aspect, expected, sample_video, tmp_path):
    out_w, out_h = output_dimensions("1080p", aspect)
    crop = build_ffmpeg_crop_filter(1920, 1080, [(0.0, 0.5)], out_w=out_w, out_h=out_h)
    mp4, _, meta = render_studio_clip(
        source_video=sample_video, clip_start_sec=0.0, clip_end_sec=2.0, trim_start=None, trim_end=None,
        crop_filter=crop, ass_content="", output_mp4=tmp_path / "o.mp4", thumb_jpg=tmp_path / "o.jpg",
        work_dir=tmp_path / "w", clip_id="c", resolution="1080p", aspect_ratio=aspect, burn_captions=False,
    )
    assert _probe(mp4) == expected


def test_studio_export_split_layout_in_filter_complex(sample_video, tmp_path):
    crop = build_ffmpeg_crop_filter(1920, 1080, [], reframe_mode="split")
    mp4, _, _ = render_studio_clip(
        source_video=sample_video, clip_start_sec=0.0, clip_end_sec=1.5, trim_start=None, trim_end=None,
        crop_filter=crop, ass_content="", output_mp4=tmp_path / "s.mp4", thumb_jpg=tmp_path / "s.jpg",
        work_dir=tmp_path / "w", clip_id="c", burn_captions=False,
    )
    assert _probe(mp4) == (1080, 1920)


def test_broll_resolves_only_inside_storage(tmp_path):
    (tmp_path / "broll").mkdir()
    img = tmp_path / "broll" / "a.png"
    img.write_bytes(b"x")
    assert _resolve_broll_path("http://localhost:8010/api/media/broll/a.png", tmp_path) == img.resolve()
    assert _resolve_broll_path("/api/media/broll/a.png", tmp_path) == img.resolve()
    assert _resolve_broll_path("/api/media/../../etc/passwd", tmp_path) is None
    assert _resolve_broll_path(str(img), tmp_path) is None  # raw filesystem paths are not accepted


# --- media serving -------------------------------------------------------------

def test_media_endpoint_never_serves_database(tmp_path):
    settings = Settings(STORAGE_DIR=str(tmp_path))
    (tmp_path / "shortsflow.db").write_bytes(b"secret tokens")
    (tmp_path / "clips" / "j").mkdir(parents=True)
    (tmp_path / "clips" / "j" / "c.mp4").write_bytes(b"video")
    (tmp_path.parent / f"{tmp_path.name}2").mkdir(exist_ok=True)

    assert Path(serve_media("clips/j/c.mp4", download=None, settings=settings).path).name == "c.mp4"
    for bad in ("shortsflow.db", "clips/../shortsflow.db", f"../{tmp_path.name}2/x", "work/j/c.ass"):
        with pytest.raises(HTTPException):
            serve_media(bad, download=None, settings=settings)


# --- YouTube ---------------------------------------------------------------------

def test_oauth_callback_rejects_unknown_state(tmp_path):
    Session, settings = _session(tmp_path)
    _oauth_states.clear()
    with Session() as db, pytest.raises(HTTPException) as exc:
        youtube_oauth_callback(code="abc", state="forged", db=db, settings=settings)
    assert exc.value.status_code == 400


def test_publish_due_clips_uploads_pending_and_marks_failures(tmp_path):
    Session, settings = _session(tmp_path)
    when = datetime.now(timezone.utc) + timedelta(hours=3)
    with Session() as db:
        db.add_all([
            YouTubeToken(id=1, credentials_json="{}"),
            Job(id="j", title="V", source_type="upload"),
            Clip(id="ok", job_id="j", start_sec=0, end_sec=30, title="A", video_path="clips/j/ok.mp4",
                 publish_status="SCHEDULED", scheduled_at=when),
            Clip(id="bad", job_id="j", start_sec=40, end_sec=70, title="B", video_path="clips/j/bad.mp4",
                 publish_status="SCHEDULED", scheduled_at=when),
            Clip(id="done", job_id="j", start_sec=80, end_sec=99, title="C", video_path="clips/j/done.mp4",
                 publish_status="SCHEDULED", scheduled_at=when, youtube_video_id="yt1"),
        ])
        db.commit()

        def fake_upload(db_, settings_, clip, publish_at=None):
            if clip.id == "bad":
                raise RuntimeError("quota exceeded")
            clip.youtube_video_id = "yt-new"
            db_.commit()
            return "yt-new"

        with patch("app.services.youtube.upload_short_to_youtube", side_effect=fake_upload) as up:
            assert publish_due_clips(db, settings) == 1
        assert {c.args[2].id for c in up.call_args_list} == {"ok", "bad"}
        assert db.get(Clip, "bad").publish_status == "FAILED"
        assert "quota" in db.get(Clip, "bad").publish_error


def test_publish_due_clips_noop_without_youtube(tmp_path):
    Session, settings = _session(tmp_path)
    with Session() as db:
        assert publish_due_clips(db, settings) == 0


def test_studio_export_with_sfx_and_broll(sample_video, tmp_path):
    ffmpeg, _ = resolve_ffmpeg_binaries()
    (tmp_path / "broll").mkdir()
    img = tmp_path / "broll" / "b.png"
    subprocess.run([ffmpeg, "-y", "-f", "lavfi", "-i", "color=c=red:s=640x360", "-frames:v", "1", str(img)],
                   capture_output=True, check=True)
    crop = build_ffmpeg_crop_filter(1920, 1080, [(0.0, 0.5)])
    mp4, _, meta = render_studio_clip(
        source_video=sample_video, clip_start_sec=0.0, clip_end_sec=2.5, trim_start=None, trim_end=None,
        crop_filter=crop, ass_content="", output_mp4=tmp_path / "x.mp4", thumb_jpg=tmp_path / "x.jpg",
        work_dir=tmp_path / "w", clip_id="c", burn_captions=False,
        sfx_markers=[{"type": "whoosh", "time": 0.5}],
        broll_items=[{"imageUrl": "/api/media/broll/b.png", "start": 1.0, "duration": 1.0}],
        storage_root=tmp_path,
    )
    assert _probe(mp4) == (1080, 1920)
    assert meta.get("has_audio") is True


def test_media_download_sets_attachment_filename(tmp_path):
    settings = Settings(STORAGE_DIR=str(tmp_path))
    (tmp_path / "clips").mkdir()
    (tmp_path / "clips" / "c.mp4").write_bytes(b"video")
    resp = serve_media("clips/c.mp4", download='My "Clip"/../x', settings=settings)
    disp = resp.headers["content-disposition"]
    assert disp.startswith("attachment") and "My%20Clip..x.mp4" in disp and "/" not in disp


def test_transcript_cache_works_on_existing_database(tmp_path):
    """Databases created before the stray transcript_cache.editor_state column must keep working."""
    from sqlalchemy import select, text

    from app.models import TranscriptCache

    engine = create_engine(f"sqlite:///{(tmp_path / 'old.db').as_posix()}")
    with engine.begin() as conn:
        conn.execute(text(
            "CREATE TABLE transcript_cache (id VARCHAR(36) PRIMARY KEY, file_sha256 VARCHAR(64) NOT NULL, "
            "language VARCHAR(16), backend_used VARCHAR(32), words JSON, segments JSON, created_at DATETIME)"
        ))
        conn.execute(text(
            "INSERT INTO transcript_cache (id, file_sha256, language, words, segments) "
            "VALUES ('t1', 'abc', 'en', '[]', '[]')"
        ))
    init_db(engine)
    with sessionmaker(bind=engine)() as db:
        row = db.scalar(select(TranscriptCache).where(TranscriptCache.file_sha256 == "abc"))
        assert row is not None and row.language == "en"


def test_delete_clip_removes_studio_exports(tmp_path):
    from app.main import delete_clip

    Session, settings = _session(tmp_path)
    d = tmp_path / "clips" / "j"
    d.mkdir(parents=True)
    for name in ("c1.mp4", "c1.jpg", "c1_studio_1080p_30fps.mp4", "c1_studio.jpg", "c2.mp4"):
        (d / name).write_bytes(b"x")
    with Session() as db:
        db.add_all([Job(id="j", title="V", source_type="upload"),
                    Clip(id="c1", job_id="j", start_sec=0, end_sec=5, title="A", video_path="clips/j/c1.mp4")])
        db.commit()
        delete_clip("c1", db=db, settings=settings)
    assert sorted(p.name for p in d.iterdir()) == ["c2.mp4"]


def test_render_workers_setting_limits_parallel_renders(monkeypatch):
    """RENDER_WORKERS=1 (small cloud servers) renders one clip at a time."""
    import threading
    import time

    from app.config import get_settings
    from app.pipeline import render

    running, peak = [0], [0]
    lock = threading.Lock()

    def fake_render(**kwargs):
        with lock:
            running[0] += 1
            peak[0] = max(peak[0], running[0])
        time.sleep(0.05)
        with lock:
            running[0] -= 1
        return kwargs["output_mp4"], None

    monkeypatch.setattr(render, "render_single_clip", fake_render)
    tasks = [{"clip_id": str(i), "source_video": "s", "start_sec": 0, "end_sec": 1, "crop_filter": "", "ass_content": "",
              "output_mp4": f"{i}.mp4", "thumb_jpg": f"{i}.jpg", "work_dir": "w"} for i in range(4)]
    monkeypatch.setenv("RENDER_WORKERS", "1")
    get_settings.cache_clear()
    try:
        render.render_clips_parallel(tasks)
        assert peak[0] == 1
    finally:
        monkeypatch.delenv("RENDER_WORKERS")
        get_settings.cache_clear()


def test_low_memory_ffmpeg_renders_valid_clip(monkeypatch, sample_video, tmp_path):
    """RENDER_WORKERS=1 caps FFmpeg threads and renders a valid 9:16 clip cleanly."""
    from app.config import get_settings
    from app.pipeline import render

    monkeypatch.setenv("RENDER_WORKERS", "1")
    get_settings.cache_clear()
    try:
        assert render._is_low_memory_mode() is True
        crop = build_ffmpeg_crop_filter(1920, 1080, [(0.0, 0.5)], out_w=1080, out_h=1920)
        mp4, jpg = render.render_single_clip(
            source_video=sample_video,
            start_sec=0.0,
            end_sec=1.5,
            crop_filter=crop,
            ass_content="",
            output_mp4=tmp_path / "lowmem.mp4",
            thumb_jpg=tmp_path / "lowmem.jpg",
            work_dir=tmp_path / "work",
            clip_id="lowmem",
        )
        assert _probe(mp4) == (1080, 1920)
        assert jpg is not None and jpg.exists()
    finally:
        monkeypatch.delenv("RENDER_WORKERS")
        get_settings.cache_clear()


def test_delete_job_removes_all_storage_folders(tmp_path):
    from app.main import delete_job

    Session, settings = _session(tmp_path)
    for sub in ("jobs/j1", "clips/j1", "work/j1"):
        d = tmp_path / sub
        d.mkdir(parents=True)
        (d / "file.mp4").write_bytes(b"data")

    with Session() as db:
        db.add(Job(id="j1", title="Big Video", source_type="upload"))
        db.add(Clip(id="c1", job_id="j1", start_sec=0, end_sec=5, title="Clip 1"))
        db.commit()
        res = delete_job("j1", db=db, settings=settings)
        assert res == {"deleted": "j1"}
        assert db.get(Job, "j1") is None
        assert db.get(Clip, "c1") is None

    for sub in ("jobs/j1", "clips/j1", "work/j1"):
        assert not (tmp_path / sub).exists()


def test_invalid_url_rejected_upfront():
    from app.main import create_job_from_path_or_url
    from app.schemas import CreateJobFromPathOrUrl

    payload = CreateJobFromPathOrUrl(source_type="url", source_input="not-a-url", rights_confirmed=True)
    with pytest.raises(HTTPException) as exc:
        create_job_from_path_or_url(payload, db=None)  # type: ignore[arg-type]
    assert exc.value.status_code == 400


def test_update_job_renames_project(tmp_path):
    from pydantic import ValidationError
    from app.main import update_job
    from app.schemas import JobUpdate

    Session, _ = _session(tmp_path)
    with Session() as db:
        db.add(Job(id="j1", title="Original Title", source_type="upload"))
        db.commit()
        updated = update_job("j1", JobUpdate(title="  Renamed Project  "), db=db)
        assert updated.title == "Renamed Project"
        assert db.get(Job, "j1").title == "Renamed Project"

        with pytest.raises(HTTPException) as missing:
            update_job("does-not-exist", JobUpdate(title="New"), db=db)
        assert missing.value.status_code == 404

    with pytest.raises(ValidationError):
        JobUpdate(title="   ")


def test_editor_preview_falls_back_to_rendered_clip_when_source_missing(tmp_path):
    from app.main import render_editor_preview, save_clip_editor_state
    from app.schemas import EditorPreviewRequest, SaveEditorStateRequest

    Session, settings = _session(tmp_path)
    clip_file = tmp_path / "clips" / "j1" / "c1.mp4"
    clip_file.parent.mkdir(parents=True)
    clip_file.write_bytes(b"rendered-clip-bytes")

    with Session() as db:
        db.add(Job(id="j1", title="V", source_type="upload", video_path="jobs/j1/deleted_source.mp4"))
        db.add(Clip(id="c1", job_id="j1", start_sec=10.0, end_sec=25.0, title="Old Title", video_path="clips/j1/c1.mp4"))
        db.commit()

        preview = render_editor_preview("c1", EditorPreviewRequest(), db=db, settings=settings)
        assert preview.video_url == "/api/media/clips/j1/c1.mp4"
        assert preview.duration == 15.0
        assert preview.note and "saved Short" in preview.note

        saved = save_clip_editor_state(
            "c1",
            SaveEditorStateRequest(editor_state={"version": 2, "cuts": []}, trim_start=1.5, trim_end=12.0, title="Edited Title"),
            db=db,
        )
        assert saved.title == "Edited Title"
        assert saved.editor_state["trim_start"] == 1.5
        assert saved.editor_state["trim_end"] == 12.0
