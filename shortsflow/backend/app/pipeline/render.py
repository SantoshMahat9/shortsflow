from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor, as_completed
from functools import lru_cache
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
) -> tuple[Path, Path | None]:
    """Render one 9:16 vertical Short with burned ASS captions using veryfast/crf 23."""
    ffmpeg_bin, _ = resolve_ffmpeg_binaries()
    output_mp4.parent.mkdir(parents=True, exist_ok=True)
    thumb_jpg.parent.mkdir(parents=True, exist_ok=True)
    work_dir.mkdir(parents=True, exist_ok=True)

    ass_path = work_dir / f"{clip_id}.ass"
    ass_path.write_text(ass_content, encoding="utf-8")

    duration = max(0.5, end_sec - start_sec)
    encoder = detect_fast_h264_encoder()
    vf = f"{crop_filter},ass='{_escape_ffmpeg_filter_path(ass_path)}'"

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
            cmd.extend(["-preset", "veryfast", "-crf", "23"])
        elif enc == "h264_nvenc":
            cmd.extend(["-preset", "p2", "-cq", "23"])
        else:
            cmd.extend(["-q:v", "65"])
        cmd.extend(["-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", str(output_mp4)])
        return cmd

    proc = subprocess.run(_build_cmd(encoder), capture_output=True, text=True, check=False)
    if proc.returncode != 0 and encoder != "libx264":
        proc = subprocess.run(_build_cmd("libx264"), capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        raise RuntimeError(f"FFmpeg clip render failed: {proc.stderr.strip()[-400:]}")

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
