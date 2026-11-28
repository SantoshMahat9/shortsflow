"""Ingest edge cases: rotated phone videos, silent videos, and Groq transcription retries."""
from pathlib import Path
import subprocess
from unittest.mock import patch

import httpx
import pytest

from app.pipeline.audio import probe_video, resolve_ffmpeg_binaries
from app.pipeline import transcribe


def _make_video(out: Path, size: str, with_audio: bool = True, rotation: int | None = None) -> Path:
    ffmpeg, _ = resolve_ffmpeg_binaries()
    base = out.with_name(out.stem + "_base.mp4")
    cmd = [ffmpeg, "-y", "-f", "lavfi", "-i", f"testsrc=size={size}:rate=10:duration=1"]
    if with_audio:
        cmd += ["-f", "lavfi", "-i", "sine=duration=1", "-c:a", "aac", "-shortest"]
    cmd += ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", str(base)]
    subprocess.run(cmd, capture_output=True, check=True)
    if rotation is None:
        return base
    proc = subprocess.run(
        [ffmpeg, "-y", "-display_rotation", str(rotation), "-i", str(base), "-c", "copy", str(out)],
        capture_output=True, text=True,
    )
    if proc.returncode != 0:
        pytest.skip("this FFmpeg build has no -display_rotation option")
    return out


def test_probe_reports_displayed_size_for_rotated_phone_video(tmp_path):
    rotated = _make_video(tmp_path / "phone.mp4", "1280x720", rotation=90)
    info = probe_video(rotated)
    assert (info.width, info.height) == (720, 1280)


def test_probe_flags_video_without_audio(tmp_path):
    assert probe_video(_make_video(tmp_path / "a.mp4", "320x240")).has_audio is True
    assert probe_video(_make_video(tmp_path / "s.mp4", "320x240", with_audio=False)).has_audio is False


def test_groq_transcription_retries_rate_limit(tmp_path):
    wav = tmp_path / "a.wav"
    wav.write_bytes(b"RIFF0000WAVE")
    calls = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] == 1:
            return httpx.Response(429, headers={"retry-after": "0"}, text="slow down")
        return httpx.Response(200, json={
            "words": [{"word": "hello", "start": 0.0, "end": 0.4}],
            "segments": [{"start": 0.0, "end": 0.4, "text": "hello"}],
        })

    real_client = httpx.Client
    with patch.object(transcribe.httpx, "Client", lambda **kw: real_client(transport=httpx.MockTransport(handler))), \
         patch.object(transcribe.time, "sleep", lambda s: None):
        words, segments = transcribe.transcribe_via_groq(wav, api_key="k")
    assert calls["n"] == 2
    assert words == [{"word": "hello", "start": 0.0, "end": 0.4}]
    assert segments[0]["text"] == "hello"


def _fake_ytdlp(tmp_path, lines: list[str], exit_code: int = 0) -> list[str]:
    """A stand-in yt-dlp: prints the given lines, writes the -o file, exits with exit_code."""
    import sys

    script = tmp_path / "fake_ytdlp.py"
    script.write_text(
        "import sys\n"
        f"for line in {lines!r}:\n    print(line, flush=True)\n"
        "out = sys.argv[sys.argv.index('-o') + 1]\n"
        f"if {exit_code} == 0:\n    open(out, 'wb').write(b'video')\n"
        f"sys.exit({exit_code})\n",
        encoding="utf-8",
    )
    return [sys.executable, str(script)]


def test_download_reports_progress(tmp_path):
    from itertools import count

    from app.pipeline import audio

    lines = [
        "[youtube] abc: Downloading webpage",
        "[download]   0.0% of  680.12MiB at  1.00MiB/s ETA 11:20",
        "[download]  42.5% of  680.12MiB at  5.10MiB/s ETA 01:30",
        "[download] 100.0% of  680.12MiB in 00:02:10",
        "[download]  50.0% of ~  3.20MiB at  1.00MiB/s ETA 00:02",
    ]
    seen: list[tuple[float, str]] = []
    ticks = count(0, 5)  # each progress line looks 5s apart, so none are throttled away
    with patch.object(audio, "resolve_ytdlp_cmd", lambda: _fake_ytdlp(tmp_path, lines)), \
         patch.object(audio.time, "monotonic", lambda: float(next(ticks))):
        out = audio.download_owned_url("https://example.com/v", tmp_path / "v.mp4",
                                       on_progress=lambda p, t: seen.append((p, t)))
    assert out.read_bytes() == b"video"
    assert seen == [(0.0, "680.12MiB"), (42.5, "680.12MiB"), (100.0, "680.12MiB"), (50.0, "3.20MiB")]


def test_download_failure_surfaces_ytdlp_error(tmp_path):
    from app.pipeline import audio

    lines = ["[youtube] abc: Downloading webpage", "ERROR: [youtube] abc: Video unavailable"]
    with patch.object(audio, "resolve_ytdlp_cmd", lambda: _fake_ytdlp(tmp_path, lines, exit_code=1)), \
         pytest.raises(RuntimeError, match="Video unavailable"):
        audio.download_owned_url("https://example.com/v", tmp_path / "v.mp4")
