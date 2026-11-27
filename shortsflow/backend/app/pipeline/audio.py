from dataclasses import dataclass
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys


@lru_cache
def resolve_ffmpeg_binaries() -> tuple[str, str]:
    """Return (ffmpeg_exe, ffprobe_exe), using system PATH first or static-ffmpeg fallback."""
    sys_ffmpeg = shutil.which("ffmpeg")
    sys_ffprobe = shutil.which("ffprobe")
    if sys_ffmpeg and sys_ffprobe:
        return sys_ffmpeg, sys_ffprobe
    try:
        from static_ffmpeg.run import get_or_fetch_platform_executables_else_raise

        return get_or_fetch_platform_executables_else_raise()
    except Exception:
        return sys_ffmpeg or "ffmpeg", sys_ffprobe or "ffprobe"


def resolve_ytdlp_cmd() -> list[str]:
    venv_bin = Path(sys.executable).parent / ("yt-dlp.exe" if sys.platform == "win32" else "yt-dlp")
    if venv_bin.exists():
        return [str(venv_bin)]
    sys_bin = shutil.which("yt-dlp")
    if sys_bin:
        return [sys_bin]
    return [sys.executable, "-m", "yt_dlp"]


@dataclass
class VideoInfo:
    duration_sec: float
    width: int
    height: int
    fps: float
    has_audio: bool = True


def compute_file_sha256(file_path: Path, chunk_bytes: int = 4 * 1024 * 1024) -> str:
    """Compute SHA-256 hash of a media file using streaming 4MB reads."""
    h = hashlib.sha256()
    with file_path.open("rb") as f:
        while chunk := f.read(chunk_bytes):
            h.update(chunk)
    return h.hexdigest()


def _rotation_degrees(vstream: dict) -> int:
    """Rotation from the display matrix side data (modern FFmpeg) or the legacy `rotate` tag."""
    for sd in vstream.get("side_data_list") or []:
        if "rotation" in sd:
            try:
                return int(round(float(sd["rotation"]))) % 360
            except (TypeError, ValueError):
                pass
    try:
        return int((vstream.get("tags") or {}).get("rotate", 0)) % 360
    except (TypeError, ValueError):
        return 0


def probe_video(video_path: Path) -> VideoInfo:
    """Read duration, dimensions, and FPS using ffprobe."""
    _, ffprobe_bin = resolve_ffmpeg_binaries()
    proc = subprocess.run(
        [
            ffprobe_bin,
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            str(video_path),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"ffprobe failed: {proc.stderr.strip()}")
    data = json.loads(proc.stdout or "{}")
    fmt = data.get("format", {})
    vstream = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), {})
    duration = float(fmt.get("duration") or vstream.get("duration") or 0.0)
    width = int(vstream.get("width") or 1920)
    height = int(vstream.get("height") or 1080)
    # Phone videos are often stored landscape with a rotation flag. FFmpeg auto-rotates when decoding,
    # so the frames we crop are portrait: report the displayed size or the 9:16 crop is computed wrong.
    if _rotation_degrees(vstream) % 180 == 90:
        width, height = height, width
    has_audio = any(s.get("codec_type") == "audio" for s in data.get("streams", []))
    rate = str(vstream.get("r_frame_rate") or "30/1")
    if "/" in rate:
        num, den = rate.split("/", 1)
        fps = float(num) / float(den) if float(den) != 0 else 30.0
    else:
        fps = float(rate)
    return VideoInfo(duration_sec=duration, width=width, height=height, fps=fps, has_audio=has_audio)


def extract_audio_16k_mono(video_path: Path, wav_path: Path) -> Path:
    """Extract 16kHz mono PCM WAV audio with ffmpeg for fast Whisper upload/inference."""
    ffmpeg_bin, _ = resolve_ffmpeg_binaries()
    wav_path.parent.mkdir(parents=True, exist_ok=True)
    proc = subprocess.run(
        [
            ffmpeg_bin,
            "-y",
            "-i",
            str(video_path),
            "-vn",
            "-ac",
            "1",
            "-ar",
            "16000",
            "-c:a",
            "pcm_s16le",
            str(wav_path),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"FFmpeg 16kHz audio extraction failed: {proc.stderr.strip()}")
    return wav_path


def download_owned_url(url: str, output_path: Path) -> Path:
    """Download an owned/licensed video URL via yt-dlp."""
    ffmpeg_bin, _ = resolve_ffmpeg_binaries()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        *resolve_ytdlp_cmd(),
        "--no-playlist",
        "-f",
        "bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best",
        "--merge-output-format",
        "mp4",
        "-o",
        str(output_path),
    ]
    if Path(ffmpeg_bin).exists():
        cmd.extend(["--ffmpeg-location", str(Path(ffmpeg_bin).parent)])
    cmd.append(url)
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        raise RuntimeError(f"yt-dlp download failed: {proc.stderr.strip() or proc.stdout.strip()}")
    return output_path
