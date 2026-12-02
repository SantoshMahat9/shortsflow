import pytest

from app.pipeline.captions import CAPTION_PRESETS, build_ass_subtitles


@pytest.mark.parametrize("template", list(CAPTION_PRESETS.keys()))
def test_build_ass_subtitles_all_templates(template):
    words = [
        {"word": "Here", "start": 10.0, "end": 10.3},
        {"word": "is", "start": 10.35, "end": 10.6},
        {"word": "why", "start": 10.65, "end": 11.0},
    ]
    ass = build_ass_subtitles(
        words=words,
        clip_start_sec=10.0,
        clip_end_sec=25.0,
        hook_title="STOP MAKING THIS MISTAKE",
        template=template,
        include_hook_banner=True,
    )
    assert "[Script Info]" in ass
    assert "Style: Caption," in ass
    assert "Style: HookBanner," in ass
    assert "STOP MAKING THIS MISTAKE" in ass.upper().replace(chr(92) + "N", " ")  # long titles wrap onto two lines
    assert "0:00:00.00,0:00:03.00,HookBanner" in ass
    assert "\\fscx110\\fscy110" in ass


def test_build_ass_subtitles_single_subtitle_no_hook_banner():
    words = [{"word": "Test", "start": 1.0, "end": 2.0}]
    ass = build_ass_subtitles(
        words=words,
        clip_start_sec=0.0,
        clip_end_sec=5.0,
        hook_title="HOOK TITLE",
        include_hook_banner=False,
    )
    assert "Style: HookBanner" not in ass
    assert "Style: Caption" in ass
    assert "TEST" in ass


def test_build_ass_subtitles_mode_original_returns_empty():
    words = [{"word": "Test", "start": 1.0, "end": 2.0}]
    ass = build_ass_subtitles(
        words=words,
        clip_start_sec=0.0,
        clip_end_sec=5.0,
        subtitle_mode="original",
    )
    assert ass == ""
