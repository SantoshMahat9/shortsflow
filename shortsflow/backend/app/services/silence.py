import logging
from pathlib import Path
import re
import subprocess

from app.pipeline.audio import resolve_ffmpeg_binaries

logger = logging.getLogger(__name__)


def detect_silence_intervals(
    video_or_audio_path: Path,
    start_sec: float = 0.0,
    duration: float | None = None,
    noise_db: float = -32.0,
    min_silence_sec: float = 0.4,
) -> tuple[list[dict], float]:
    """
    Runs FFmpeg silencedetect filter and parses exact silence start/end intervals.
    Returns (list_of_intervals, total_silence_duration).
    """
    ffmpeg_bin, _ = resolve_ffmpeg_binaries()
    cmd = [
        ffmpeg_bin,
        "-y",
        "-ss", f"{max(0.0, start_sec):.3f}",
        "-i", str(video_or_audio_path),
    ]
    if duration and duration > 0:
        cmd.extend(["-t", f"{duration:.3f}"])

    cmd.extend([
        "-af", f"silencedetect=noise={noise_db}dB:d={min_silence_sec}",
        "-f", "null",
        "-",
    ])

    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    stderr = proc.stderr or ""

    start_pattern = re.compile(r"silence_start:\s*([0-9.]+)")
    end_pattern = re.compile(r"silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)")

    intervals: list[dict] = []
    current_start: float | None = None

    for line in stderr.splitlines():
        sm = start_pattern.search(line)
        if sm:
            try:
                current_start = float(sm.group(1))
            except ValueError:
                pass
            continue

        em = end_pattern.search(line)
        if em:
            try:
                end_t = float(em.group(1))
                dur = float(em.group(2))
                st = current_start if current_start is not None else max(0.0, end_t - dur)
                intervals.append({
                    "start": round(st, 2),
                    "end": round(end_t, 2),
                    "duration": round(dur, 2),
                })
                current_start = None
            except ValueError:
                pass

    # Silence running to the very end may have no silence_end line.
    if current_start is not None and duration and duration > current_start:
        intervals.append({
            "start": round(current_start, 2),
            "end": round(duration, 2),
            "duration": round(duration - current_start, 2),
        })

    total_dur = sum(i["duration"] for i in intervals)
    return intervals, round(total_dur, 2)
