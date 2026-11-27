"""Brand Kit is saved in the backend and applied to rendered captions."""
import subprocess

from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import Settings
from app.database import init_db
from app.main import get_automation_settings, update_automation_settings
from app.pipeline.audio import resolve_ffmpeg_binaries
from app.pipeline.captions import BRAND_ACCENT_ASS, CAPTION_PRESETS, build_ass_subtitles
from app.pipeline.orchestrator import load_brand_kit
from app.schemas import AutomationSettingsUpdate, BrandKit

WORDS = [{"word": "hello", "start": 0.0, "end": 0.4}, {"word": "world", "start": 0.45, "end": 0.9}]
BRAND = {
    "primaryAccent": "emerald", "defaultTextCase": "title", "defaultTypeface": "Montserrat Black",
    "watermarkEnabled": True, "watermarkText": "@mychannel", "safeZoneMarginPx": 80,
}


def _session(tmp_path):
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    init_db(engine)
    return sessionmaker(bind=engine), Settings(STORAGE_DIR=str(tmp_path), WATCH_DIR=str(tmp_path / "w"))


def test_brand_kit_is_saved_and_loaded(tmp_path):
    Session, settings = _session(tmp_path)
    with Session() as db:
        assert get_automation_settings(db=db, settings=settings).brand_kit is None
        assert load_brand_kit(db) is None
        update_automation_settings(AutomationSettingsUpdate(brand_kit=BrandKit(**BRAND)), db=db, settings=settings)
        out = get_automation_settings(db=db, settings=settings)
        assert out.brand_kit.watermarkText == "@mychannel"
        assert load_brand_kit(db)["primaryAccent"] == "emerald"


def test_captions_use_brand_accent_case_font_and_watermark():
    ass = build_ass_subtitles(WORDS, 0.0, 2.0, template="hormozi", include_hook_banner=False, brand=BRAND)
    assert BRAND_ACCENT_ASS["emerald"] in ass
    assert CAPTION_PRESETS["hormozi"].highlight_ass not in ass.split("[Events]")[1]
    assert "Style: Caption,Montserrat Black," in ass
    assert "HELLO" not in ass and "hello" in ass  # title case kept instead of the preset's ALL CAPS
    assert "Watermark,,0,0,0,,@mychannel" in ass
    assert ",80,80,80,1" in ass  # safe-zone margin


def test_without_brand_kit_captions_are_unchanged():
    assert build_ass_subtitles(WORDS, 0.0, 2.0, brand=None) == build_ass_subtitles(WORDS, 0.0, 2.0)
    assert "Watermark" not in build_ass_subtitles(WORDS, 0.0, 2.0)


def test_original_caption_mode_still_burns_only_the_watermark():
    ass = build_ass_subtitles(WORDS, 0.0, 2.0, subtitle_mode="original", brand=BRAND)
    events = ass.split("[Events]")[1]
    assert "@mychannel" in events and ",Caption," not in events
    assert build_ass_subtitles(WORDS, 0.0, 2.0, subtitle_mode="original") == ""


def test_existing_database_gets_brand_kit_column(tmp_path):
    engine = create_engine(f"sqlite:///{(tmp_path / 'old.db').as_posix()}")
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE automation_settings (id INTEGER PRIMARY KEY, daily_post_limit INTEGER)"))
    init_db(engine)
    with engine.begin() as conn:
        cols = {r[1] for r in conn.execute(text("PRAGMA table_info(automation_settings)"))}
    assert "brand_kit" in cols


def test_watermark_ass_burns_with_ffmpeg(tmp_path):
    ffmpeg, _ = resolve_ffmpeg_binaries()
    ass_path = tmp_path / "w.ass"
    ass_path.write_text(build_ass_subtitles(WORDS, 0.0, 1.0, brand=BRAND), encoding="utf-8")
    from app.pipeline.render import _escape_ffmpeg_filter_path

    proc = subprocess.run(
        [ffmpeg, "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=1080x1920:d=1",
         "-vf", f"ass='{_escape_ffmpeg_filter_path(ass_path)}'", "-f", "null", "-"],
        capture_output=True, text=True,
    )
    assert proc.returncode == 0, proc.stderr[-300:]
