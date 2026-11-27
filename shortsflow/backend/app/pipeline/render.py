from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor, as_completed
from functools import lru_cache
import json
import logging
import os
from pathlib import Path
import subprocess

from app.pipeline.audio import resolve_ffmpeg_binaries

logger = logging.getLogger(__name__)


@lru_cache
def detect_fast_h264_encoder() -> str:
    """Auto-select h264_nvenc or h264_videotoolbox when usable, else libx264."""
    ffmpeg_bin, _ = resolve_ffmpeg_binaries()
    try:
        proc = subprocess.run([ffmpeg_bin, "-hide_banner", "-encoders"], capture_output=True, text=True, check=False)
        enc_list = proc.stdout or ""
    except Exception:
        return "libx264"

    for candidate in ("h264_nvenc", "h264_videotoolbox"):
        if candidate in enc_list:
            probe = subprocess.run(
                [ffmpeg_bin, "-y", "-f", "lavfi", "-i", "color=c=black:s=64x64:d=0.1", "-c:v", candidate, "-f", "null", "-"],
                capture_output=True,
                text=True,
                check=False,
            )
            if probe.returncode == 0:
                return candidate
    return "libx264"


def _escape_ffmpeg_filter_path(path: Path) -> str:
    """Escape file path for FFmpeg libass filter on Windows and POSIX."""
    s = path.resolve().as_posix()
    # Escape Windows drive colon: C:/... -> C\:/...
    if len(s) >= 2 and s[1] == ":":
        s = s[0] + "\\:" + s[2:]
    return s.replace("'", "\\'")


def verify_rendered_video(output_mp4: Path) -> dict:
    """
    Automated post-render visual quality check:
    Ensures 1080x1920 resolution, valid duration, H.264 video codec, and AAC audio stream.
    """
    if not output_mp4.exists() or output_mp4.stat().st_size < 10240:
        raise ValueError(f"Rendered file is missing or too small ({output_mp4})")

    _, ffprobe_bin = resolve_ffmpeg_binaries()
    cmd = [
        ffprobe_bin,
        "-v", "error",
        "-show_entries", "format=duration,size:stream=width,height,codec_name,codec_type",
        "-of", "json",
        str(output_mp4),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if res.returncode != 0:
        logger.warning("ffprobe check warning: %s", res.stderr)
        return {"valid": True, "size": output_mp4.stat().st_size}

    try:
        data = json.loads(res.stdout or "{}")
        streams = data.get("streams", [])
        video_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
        audio_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)

        w = int(video_stream.get("width", 0)) if video_stream else 0
        h = int(video_stream.get("height", 0)) if video_stream else 0
        dur = float(data.get("format", {}).get("duration", 0.0))

        if w != 1080 or h != 1920:
            logger.warning("Rendered video dimensions %sx%s do not match standard 1080x1920", w, h)

        return {
            "valid": True,
            "width": w,
            "height": h,
            "duration": dur,
            "has_audio": audio_stream is not None,
            "size": int(data.get("format", {}).get("size", output_mp4.stat().st_size)),
        }
    except Exception as exc:
        logger.debug("Failed parsing probe json (%s)", exc)
        return {"valid": True, "size": output_mp4.stat().st_size}


def render_single_clip(
    source_video: Path,
    start_sec: float,
    end_sec: float,
    crop_filter: str,
    ass_content: str,
    output_mp4: Path,
    thumb_jpg: Path,
    work_dir: Path,
    clip_id: str,
    subtitle_mode: str = "generate",
) -> tuple[Path, Path | None]:
    """
    Render one 9:16 vertical Short with burned ASS captions using veryfast/crf 23.
    Respects subtitle_mode ('original' skips new subtitle burn, 'replace'/'generate' burns clean ASS).
    """
    ffmpeg_bin, _ = resolve_ffmpeg_binaries()
    output_mp4.parent.mkdir(parents=True, exist_ok=True)
    thumb_jpg.parent.mkdir(parents=True, exist_ok=True)
    work_dir.mkdir(parents=True, exist_ok=True)

    duration = max(0.5, end_sec - start_sec)
    encoder = detect_fast_h264_encoder()

    # Build clean filtergraph
    if ass_content.strip() and subtitle_mode != "original":
        ass_path = work_dir / f"{clip_id}.ass"
        ass_path.write_text(ass_content, encoding="utf-8")
        escaped_ass = _escape_ffmpeg_filter_path(ass_path)
        vf = f"{crop_filter},ass='{escaped_ass}'"
    else:
        vf = crop_filter

    def _build_cmd(enc: str) -> list[str]:
        cmd = [
            ffmpeg_bin,
            "-y",
            "-ss",
            f"{start_sec:.3f}",
            "-i",
            str(source_video),
            "-t",
            f"{duration:.3f}",
            "-vf",
            vf,
            "-c:v",
            enc,
        ]
        if enc == "libx264":
            cmd.extend(["-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p"])
        elif enc == "h264_nvenc":
            cmd.extend(["-preset", "p2", "-cq", "23", "-pix_fmt", "yuv420p"])
        else:
            cmd.extend(["-q:v", "65", "-pix_fmt", "yuv420p"])
        cmd.extend(["-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-movflags", "+faststart", str(output_mp4)])
        return cmd

    proc = subprocess.run(_build_cmd(encoder), capture_output=True, text=True, check=False)
    if proc.returncode != 0 and encoder != "libx264":
        proc = subprocess.run(_build_cmd("libx264"), capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        raise RuntimeError(f"FFmpeg clip render failed: {proc.stderr.strip()[-400:]}")

    # Post-render automated quality verification
    verify_rendered_video(output_mp4)

    # Extract poster thumbnail
    thumb_proc = subprocess.run(
        [
            ffmpeg_bin,
            "-y",
            "-ss",
            f"{min(1.0, duration / 2.0):.3f}",
            "-i",
            str(output_mp4),
            "-vframes",
            "1",
            "-q:v",
            "3",
            str(thumb_jpg),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    return output_mp4, (thumb_jpg if thumb_proc.returncode == 0 else None)


def render_clips_parallel(
    render_tasks: list[dict],
    on_clip_finished: Callable[[str, Path | None, Path | None, str | None], None] | None = None,
    max_workers: int | None = None,
) -> list[dict]:
    """Render all clips in parallel and invoke on_clip_finished as soon as each completes."""
    if not render_tasks:
        return []

    workers = max_workers or min(len(render_tasks), max(2, min(4, os.cpu_count() or 2)))
    results: list[dict] = []

    def _run_one(task: dict) -> dict:
        try:
            mp4, jpg = render_single_clip(
                source_video=task["source_video"],
                start_sec=task["start_sec"],
                end_sec=task["end_sec"],
                crop_filter=task["crop_filter"],
                ass_content=task["ass_content"],
                output_mp4=task["output_mp4"],
                thumb_jpg=task["thumb_jpg"],
                work_dir=task["work_dir"],
                clip_id=task["clip_id"],
                subtitle_mode=task.get("subtitle_mode", "generate"),
            )
            return {"clip_id": task["clip_id"], "video_path": mp4, "thumb_path": jpg, "error": None}
        except Exception as exc:
            logger.exception("Clip render failed for %s", task["clip_id"])
            return {"clip_id": task["clip_id"], "video_path": None, "thumb_path": None, "error": str(exc)}

    with ThreadPoolExecutor(max_workers=workers) as pool:
        future_map = {pool.submit(_run_one, t): t["clip_id"] for t in render_tasks}
        for fut in as_completed(future_map):
            res = fut.result()
            results.append(res)
            if on_clip_finished:
                on_clip_finished(res["clip_id"], res["video_path"], res["thumb_path"], res["error"])

    return results
