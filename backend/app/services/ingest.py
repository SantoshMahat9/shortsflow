from dataclasses import dataclass
from functools import lru_cache
import json
import logging
from pathlib import Path
import shutil
import subprocess
import sys

from app.storage import StorageAdapter

logger = logging.getLogger(__name__)

ALLOWED_VIDEO_EXTENSIONS = {".mp4", ".mov", ".webm"}


@lru_cache
def _resolve_ffmpeg_binaries() -> tuple[str, str]:
    """Return (ffmpeg_exe, ffprobe_exe), using system PATH first or static-ffmpeg fallback."""
    sys_ffmpeg = shutil.which("ffmpeg")
    sys_ffprobe = shutil.which("ffprobe")
    if sys_ffmpeg and sys_ffprobe:
        return sys_ffmpeg, sys_ffprobe

    try:
        from static_ffmpeg.run import get_or_fetch_platform_executables_else_raise

        ffmpeg_path, ffprobe_path = get_or_fetch_platform_executables_else_raise()
        return ffmpeg_path, ffprobe_path
    except Exception:
        return sys_ffmpeg or "ffmpeg", sys_ffprobe or "ffprobe"


def _resolve_ytdlp_cmd() -> list[str]:
    """Return base command to invoke yt-dlp reliably inside venv or container."""
    venv_bin = Path(sys.executable).parent / ("yt-dlp.exe" if sys.platform == "win32" else "yt-dlp")
    if venv_bin.exists():
        return [str(venv_bin)]
    sys_bin = shutil.which("yt-dlp")
    if sys_bin:
        return [sys_bin]
    return [sys.executable, "-m", "yt_dlp"]


@dataclass
class VideoProbeResult:
    duration_sec: float
    width: int
    height: int
    fps: float


def validate_video_filename(filename: str) -> str:
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_VIDEO_EXTENSIONS:
        raise ValueError(
            f"Unsupported video extension '{ext}'. Allowed: {', '.join(sorted(ALLOWED_VIDEO_EXTENSIONS))}"
        )
    return ext


def save_upload_chunk(storage: StorageAdapter, upload_id: str, chunk_index: int, payload: bytes) -> Path:
    """Persist an uploaded file chunk under temporary upload directory."""
    chunk_key = f"uploads/{upload_id}/chunk_{chunk_index:06d}.part"
    chunk_path = storage.resolve_local_path(chunk_key)
    chunk_path.write_bytes(payload)
    return chunk_path


def assemble_upload_chunks(
    storage: StorageAdapter,
    upload_id: str,
    filename: str,
    total_chunks: int,
    project_id: str,
) -> str:
    """Assemble uploaded chunks into canonical project source video file."""
    ext = validate_video_filename(filename)
    dest_key = f"projects/{project_id}/source{ext}"
    dest_path = storage.resolve_local_path(dest_key)

    with dest_path.open("wb") as out_f:
        for idx in range(total_chunks):
            chunk_path = storage.resolve_local_path(f"uploads/{upload_id}/chunk_{idx:06d}.part")
            if not chunk_path.exists():
                raise FileNotFoundError(f"Missing upload chunk {idx} for upload_id={upload_id}")
            with chunk_path.open("rb") as in_f:
                shutil.copyfileobj(in_f, out_f, length=1024 * 1024)

    chunk_dir = storage.resolve_local_path(f"uploads/{upload_id}/chunk_000000.part").parent
    shutil.rmtree(chunk_dir, ignore_errors=True)
    return storage.save_local_file(dest_path, dest_key)


def _run_cmd(cmd: list[str], error_prefix: str) -> subprocess.CompletedProcess[str]:
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        raise RuntimeError(f"{error_prefix}: {proc.stderr.strip() or proc.stdout.strip()}")
    return proc


def probe_video(video_path: Path) -> VideoProbeResult:
    """Inspect video duration, resolution, and frame rate via ffprobe."""
    _, ffprobe_bin = _resolve_ffmpeg_binaries()
    cmd = [
        ffprobe_bin,
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(video_path),
    ]
    proc = _run_cmd(cmd, "ffprobe failed")
    data = json.loads(proc.stdout or "{}")
    fmt = data.get("format", {})
    streams = data.get("streams", [])
    video_stream = next((s for s in streams if s.get("codec_type") == "video"), {})

    duration = float(fmt.get("duration") or video_stream.get("duration") or 0.0)
    width = int(video_stream.get("width") or 1920)
    height = int(video_stream.get("height") or 1080)

    fps_raw = video_stream.get("r_frame_rate") or "30/1"
    if "/" in str(fps_raw):
        num, den = str(fps_raw).split("/", 1)
        fps = float(num) / float(den) if float(den) != 0 else 30.0
    else:
        fps = float(fps_raw)

    return VideoProbeResult(duration_sec=duration, width=width, height=height, fps=fps)


def extract_audio_wav(
    video_path: Path,
    output_wav_path: Path,
    start_sec: float = 0.0,
    end_sec: float | None = None,
) -> Path:
    """Extract 16kHz mono PCM WAV audio for Whisper & Librosa analysis."""
    ffmpeg_bin, _ = _resolve_ffmpeg_binaries()
    output_wav_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [ffmpeg_bin, "-y"]
    if start_sec > 0:
        cmd.extend(["-ss", f"{start_sec:.3f}"])
    if end_sec is not None and end_sec > start_sec:
        cmd.extend(["-to", f"{end_sec:.3f}"])
    cmd.extend([
        "-i",
        str(video_path),
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-c:a",
        "pcm_s16le",
        str(output_wav_path),
    ])
    _run_cmd(cmd, "FFmpeg audio extraction failed")
    return output_wav_path


def parse_yt_heatmap(raw_heatmap: list[dict] | None) -> list[dict]:
    """Normalize yt-dlp 'Most Replayed' heatmap entries into sorted spike buckets."""
    if not raw_heatmap:
        return []
    normalized: list[dict] = []
    for item in raw_heatmap:
        try:
            start = float(item.get("start_time", 0.0))
            end = float(item.get("end_time", start + 1.0))
            value = float(item.get("value", 0.0))
            normalized.append({
                "start_sec": round(start, 3),
                "end_sec": round(max(end, start + 0.1), 3),
                "value": round(max(0.0, min(1.0, value)), 4),
            })
        except (TypeError, ValueError):
            continue
    return sorted(normalized, key=lambda x: x["start_sec"])


def fetch_youtube_metadata(youtube_url: str) -> dict:
    """Run yt-dlp --dump-json to retrieve video metadata and Most Replayed heatmap."""
    cmd = [
        *_resolve_ytdlp_cmd(),
        "--dump-json",
        "--no-playlist",
        "--skip-download",
        youtube_url,
    ]
    proc = _run_cmd(cmd, "yt-dlp metadata fetch failed")
    raw = json.loads(proc.stdout)
    return {
        "id": raw.get("id"),
        "title": raw.get("title") or "YouTube Video",
        "uploader": raw.get("uploader"),
        "duration_sec": float(raw.get("duration") or 0.0),
        "thumbnail": raw.get("thumbnail"),
        "description": (raw.get("description") or "")[:2000],
        "heatmap": parse_yt_heatmap(raw.get("heatmap")),
    }


def download_youtube_video(youtube_url: str, output_path: Path, max_height: int = 1080) -> Path:
    """Download a YouTube video in best compatible MP4 format up to max_height."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg_bin, _ = _resolve_ffmpeg_binaries()
    cmd = [
        *_resolve_ytdlp_cmd(),
        "--no-playlist",
        "--ffmpeg-location",
        str(Path(ffmpeg_bin).parent) if Path(ffmpeg_bin).exists() else "",
        "-f",
        f"bestvideo[height<={max_height}][ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best",
        "--merge-output-format",
        "mp4",
        "-o",
        str(output_path),
        youtube_url,
    ]
    cmd = [c for c in cmd if c != ""]
    _run_cmd(cmd, "yt-dlp video download failed")
    return output_path


def format_section_range(start_sec: float, end_sec: float) -> str:
    """Format timestamp range for yt-dlp --download-sections."""
    return f"*{max(0.0, start_sec):.2f}-{max(start_sec + 0.1, end_sec):.2f}"


def download_youtube_section(
    youtube_url: str,
    start_sec: float,
    end_sec: float,
    output_path: Path,
    max_height: int = 1080,
) -> Path:
    """Fast-download only a specific timestamp section via yt-dlp --download-sections."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg_bin, _ = _resolve_ffmpeg_binaries()
    section = format_section_range(start_sec, end_sec)
    cmd = [
        *_resolve_ytdlp_cmd(),
        "--no-playlist",
        "--ffmpeg-location",
        str(Path(ffmpeg_bin).parent) if Path(ffmpeg_bin).exists() else "",
        "--download-sections",
        section,
        "-f",
        f"bestvideo[height<={max_height}][ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best",
        "--merge-output-format",
        "mp4",
        "-o",
        str(output_path),
        youtube_url,
    ]
    cmd = [c for c in cmd if c != ""]
    _run_cmd(cmd, "yt-dlp section download failed")
    return output_path


def detect_ffmpeg_h264_encoder(hwaccel_pref: str = "auto") -> str:
    """Prefer h264_nvenc when available and requested, with automatic fallback to libx264."""
    if hwaccel_pref == "cpu":
        return "libx264"
    ffmpeg_bin, _ = _resolve_ffmpeg_binaries()
    try:
        proc = subprocess.run([ffmpeg_bin, "-hide_banner", "-encoders"], capture_output=True, text=True, check=False)
        if "h264_nvenc" in (proc.stdout or ""):
            probe_nvenc = subprocess.run(
                [ffmpeg_bin, "-y", "-f", "lavfi", "-i", "color=c=black:s=64x64:d=0.1", "-c:v", "h264_nvenc", "-f", "null", "-"],
                capture_output=True,
                text=True,
                check=False,
            )
            if probe_nvenc.returncode == 0:
                return "h264_nvenc"
    except Exception:
        pass
    return "libx264"


def extract_preview_clip(
    source_video_path: Path,
    start_sec: float,
    end_sec: float,
    output_path: Path,
    thumbnail_path: Path | None = None,
    hwaccel_pref: str = "auto",
) -> tuple[Path, Path | None]:
    """Render a vertical 9:16 preview cut (center-cropped in Milestone 1; 4-mode reframer in Milestone 2)."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg_bin, _ = _resolve_ffmpeg_binaries()
    duration = max(0.5, end_sec - start_sec)
    encoder = detect_ffmpeg_h264_encoder(hwaccel_pref)
    vf = "scale=-2:1920,crop=1080:1920:(iw-1080)/2:0,setsar=1"

    cmd = [
        ffmpeg_bin,
        "-y",
        "-ss",
        f"{start_sec:.3f}",
        "-i",
        str(source_video_path),
        "-t",
        f"{duration:.3f}",
        "-vf",
        vf,
        "-c:v",
        encoder,
        "-preset",
        "fast" if encoder == "libx264" else "p4",
        "-crf" if encoder == "libx264" else "-cq",
        "22",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-movflags",
        "+faststart",
        str(output_path),
    ]
    try:
        _run_cmd(cmd, "FFmpeg preview clip render failed")
    except RuntimeError:
        if encoder != "libx264":
            fallback_cmd = [c if c != encoder else "libx264" for c in cmd]
            fallback_cmd = [("-preset" if c == "-preset" else "-crf" if c == "-cq" else "fast" if c == "p4" else c) for c in fallback_cmd]
            _run_cmd(fallback_cmd, "FFmpeg libx264 fallback render failed")
        else:
            raise

    if thumbnail_path is not None:
        thumbnail_path.parent.mkdir(parents=True, exist_ok=True)
        thumb_cmd = [
            ffmpeg_bin,
            "-y",
            "-ss",
            f"{min(1.0, duration / 2.0):.3f}",
            "-i",
            str(output_path),
            "-vframes",
            "1",
            "-q:v",
            "3",
            str(thumbnail_path),
        ]
        try:
            _run_cmd(thumb_cmd, "FFmpeg thumbnail generation failed")
        except RuntimeError as exc:
            logger.warning("Thumbnail generation failed: %s", exc)
            thumbnail_path = None

    return output_path, thumbnail_path
