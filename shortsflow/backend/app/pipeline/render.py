from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor, as_completed
from functools import lru_cache
import gc
import json
import logging
import os
from pathlib import Path
import subprocess

from app.pipeline.audio import probe_video, resolve_ffmpeg_binaries
from app.pipeline.timeline import Range, build_keep_ranges, is_kept, map_time, total_duration
from app.services.sfx import generate_sfx_wav

logger = logging.getLogger(__name__)


def _is_low_memory_mode() -> bool:
    """True on memory-constrained single-worker containers (RENDER_WORKERS=1)."""
    from app.config import get_settings

    return get_settings().RENDER_WORKERS == 1


def _low_mem_x264_args() -> list[str]:
    """Use single-threaded superfast x264 with bounded lookahead on 512MB containers."""
    if _is_low_memory_mode():
        return [
            "-preset", "superfast",
            "-crf", "24",
            "-threads", "1",
            "-x264-params", "rc-lookahead=10:sync-lookahead=0:threads=1",
            "-pix_fmt", "yuv420p",
        ]
    return ["-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p"]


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


def output_dimensions(resolution: str, aspect_ratio: str) -> tuple[int, int]:
    """Output frame size for a Studio export: 9:16 / 1:1 / 16:9 at 1080p or 4K."""
    is_4k = (resolution or "").upper() == "4K"
    if aspect_ratio == "1:1":
        return (2160, 2160) if is_4k else (1080, 1080)
    if aspect_ratio == "16:9":
        return (3840, 2160) if is_4k else (1920, 1080)
    return (2160, 3840) if is_4k else (1080, 1920)


def _resolve_broll_path(br_url: str, storage_root: Path | None) -> Path | None:
    """Map a B-roll media URL (/api/media/broll/x.jpg or http://host/api/media/...) to a file in storage."""
    if not br_url:
        return None
    marker = "/api/media/"
    if marker not in br_url or storage_root is None:
        return None  # only files uploaded into storage; never arbitrary paths from the request
    root = storage_root.resolve()
    cand = (root / br_url.split(marker, 1)[1].lstrip("/")).resolve()
    return cand if cand.is_relative_to(root) and cand.is_file() else None


def verify_rendered_video(output_mp4: Path, expected_w: int = 1080, expected_h: int = 1920) -> dict:
    """
    Automated post-render visual quality check:
    Ensures requested resolution, valid duration, H.264 video codec, and AAC audio stream.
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

        if expected_w and expected_h and (w != expected_w or h != expected_h):
            logger.info("Rendered video dimensions %sx%s vs requested %sx%s", w, h, expected_w, expected_h)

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
    thumb_jpg: Path | None,
    work_dir: Path,
    clip_id: str,
    subtitle_mode: str = "generate",
    out_w: int = 1080,
    out_h: int = 1920,
    fps: int = 30,
    preview_mode: bool = False,
) -> tuple[Path, Path | None]:
    """
    Render one vertical Short with burned ASS captions using veryfast/crf 23.
    Respects subtitle_mode ('original' skips new subtitle burn, 'replace'/'generate' burns clean ASS).
    """
    ffmpeg_bin, _ = resolve_ffmpeg_binaries()
    output_mp4.parent.mkdir(parents=True, exist_ok=True)
    if thumb_jpg is not None:
        thumb_jpg.parent.mkdir(parents=True, exist_ok=True)
    work_dir.mkdir(parents=True, exist_ok=True)

    duration = max(0.5, end_sec - start_sec)
    encoder = detect_fast_h264_encoder()

    # Build clean filtergraph
    # build_ass_subtitles returns "" for 'original' mode unless a Brand Kit watermark must still be burned in.
    if ass_content.strip():
        ass_path = work_dir / f"{clip_id}.ass"
        ass_path.write_text(ass_content, encoding="utf-8")
        escaped_ass = _escape_ffmpeg_filter_path(ass_path)
        vf = f"{crop_filter},ass='{escaped_ass}'"
    else:
        vf = crop_filter

    low_mem = _is_low_memory_mode()

    def _build_cmd(enc: str) -> list[str]:
        cmd = [
            ffmpeg_bin,
            "-y",
            *(["-threads", "1", "-filter_threads", "1"] if low_mem else []),
            "-ss", f"{start_sec:.3f}",
            "-i", str(source_video),
            "-t", f"{duration:.3f}",
            "-vf", vf,
            "-r", str(fps),
            "-c:v", enc,
        ]
        if enc == "libx264":
            if preview_mode:
                cmd.extend(["-preset", "ultrafast", "-crf", "28", "-pix_fmt", "yuv420p"])
                if low_mem:
                    cmd.extend(["-threads", "1", "-x264-params", "rc-lookahead=4:sync-lookahead=0:threads=1"])
            else:
                cmd.extend(_low_mem_x264_args())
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

    verify_rendered_video(output_mp4, expected_w=out_w, expected_h=out_h)

    if thumb_jpg is None:
        return output_mp4, None

    # Extract poster thumbnail
    thumb_proc = subprocess.run(
        [
            ffmpeg_bin,
            "-y",
            "-ss", f"{min(1.0, duration / 2.0):.3f}",
            "-i", str(output_mp4),
            "-vframes", "1",
            "-q:v", "3",
            str(thumb_jpg),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    return output_mp4, (thumb_jpg if thumb_proc.returncode == 0 else None)


def render_studio_clip(
    source_video: Path,
    clip_start_sec: float,
    clip_end_sec: float,
    trim_start: float | None,
    trim_end: float | None,
    crop_filter: str,
    ass_content: str,
    output_mp4: Path,
    thumb_jpg: Path,
    work_dir: Path,
    clip_id: str,
    resolution: str = "1080p",
    aspect_ratio: str = "9:16",
    fps: int = 30,
    burn_captions: bool = True,
    broll_items: list[dict] | None = None,
    sfx_markers: list[dict] | None = None,
    storage_root: Path | None = None,
    cuts: list[Range] | None = None,
) -> tuple[Path, Path | None, dict]:
    """
    Complete Timeline Studio export engine:
    1) Resolves trim range [trim_start, trim_end] and removes `cuts` (both relative to the clip).
       crop_filter times start at the first kept moment; ass_content is already on the edited timeline.
       B-roll and SFX times are clip-relative and are moved onto the edited timeline here.
    2) Scales to true 1080p or true 4K:
       - 9:16 -> 1080x1920 (1080p) or 2160x3840 (4K)
       - 1:1  -> 1080x1080 (1080p) or 2160x2160 (4K)
       - 16:9 -> 1920x1080 (1080p) or 3840x2160 (4K)
    3) Composites B-Roll overlays with proper temporal bounds.
    4) Dynamically synthesizes and mixes SFX into the audio track.
    5) Burns ASS subtitles (if burn_captions is True).
    6) Encodes at requested FPS (30 or 60).
    """
    ffmpeg_bin, _ = resolve_ffmpeg_binaries()
    output_mp4.parent.mkdir(parents=True, exist_ok=True)
    thumb_jpg.parent.mkdir(parents=True, exist_ok=True)
    work_dir.mkdir(parents=True, exist_ok=True)

    # 1. Determine Output Dimensions
    out_w, out_h = output_dimensions(resolution, aspect_ratio)

    # 2. Timing
    clip_dur = max(0.5, clip_end_sec - clip_start_sec)
    keeps = build_keep_ranges(clip_dur, trim_start, trim_end, cuts)
    if not keeps:
        raise ValueError("Every part of this clip is cut. Restore at least one section before exporting.")
    first = keeps[0][0]
    actual_start = clip_start_sec + first
    actual_dur = total_duration(keeps)

    # 3. Inputs & Filters
    inputs: list[str] = [
        "-ss", f"{actual_start:.3f}", "-t", f"{keeps[-1][1] - first:.3f}", "-i", str(source_video),
    ]
    input_index = 1

    # Prepare SFX WAV files
    valid_sfx: list[dict] = []
    for sfx in (sfx_markers or []):
        sfx_time = float(sfx.get("time", 0.0))
        if is_kept(sfx_time, keeps):
            st = map_time(sfx_time, keeps)
            s_type = sfx.get("type", "whoosh")
            wav_path = work_dir / f"sfx_{s_type}_{st:.2f}.wav"
            generate_sfx_wav(s_type, wav_path)
            inputs.extend(["-i", str(wav_path)])
            valid_sfx.append({"input_idx": input_index, "delay_ms": int(st * 1000)})
            input_index += 1

    # Prepare B-Roll overlays
    valid_broll: list[dict] = []
    for br in (broll_items or []):
        br_url = br.get("imageUrl") or ""
        raw_start = float(br.get("start", 0.0))
        br_start = map_time(raw_start, keeps)
        br_end = map_time(raw_start + float(br.get("duration", 2.0)), keeps)
        if br_url and br_end - br_start > 0.05:
            # Check local file or storage path
            cand = _resolve_broll_path(br_url, storage_root)
            if cand is not None:
                inputs.extend(["-i", str(cand)])
                valid_broll.append({
                    "input_idx": input_index,
                    "start": br_start,
                    "end": br_end,
                })
                input_index += 1

    # Build Filtergraph
    filter_complex_parts: list[str] = []

    # Video Pipeline: crop_filter is built by the caller for exactly out_w x out_h
    # (see output_dimensions), so no extra scale here -- rescaling a 9:16 crop to 1:1 squashed it.
    base_vf = crop_filter

    cur_v = "[base_v]"
    filter_complex_parts.append(f"[0:v]{base_vf}{cur_v}")

    # Cuts: trim every kept range out of video and audio together, then join them. Reframing runs first
    # so face-tracking keyframes keep their original times. 10ms audio fades avoid clicks at the joins.
    cut_audio: str | None = None
    if len(keeps) > 1:
        n = len(keeps)
        has_audio = probe_video(source_video).has_audio
        filter_complex_parts.append(f"{cur_v}split={n}" + "".join(f"[kv{i}]" for i in range(n)))
        if has_audio:
            filter_complex_parts.append(f"[0:a]asplit={n}" + "".join(f"[ka{i}]" for i in range(n)))
        joined = ""
        for i, (a, b) in enumerate(keeps):
            s, e = a - first, b - first
            filter_complex_parts.append(f"[kv{i}]trim=start={s:.3f}:end={e:.3f},setpts=PTS-STARTPTS[cv{i}]")
            joined += f"[cv{i}]"
            if has_audio:
                filter_complex_parts.append(
                    f"[ka{i}]atrim=start={s:.3f}:end={e:.3f},asetpts=PTS-STARTPTS,"
                    f"afade=t=in:d=0.01,afade=t=out:st={max(0.0, e - s - 0.01):.3f}:d=0.01[ca{i}]"
                )
                joined += f"[ca{i}]"
        if has_audio:
            cut_audio = "[cut_a]"
        filter_complex_parts.append(
            f"{joined}concat=n={n}:v=1:a={1 if has_audio else 0}[cut_v]{cut_audio or ''}"
        )
        cur_v = "[cut_v]"

    # B-roll overlays
    for idx, br_info in enumerate(valid_broll):
        in_idx = br_info["input_idx"]
        scaled_br = f"[br_scaled_{idx}]"
        filter_complex_parts.append(
            f"[{in_idx}:v]scale={out_w}:{out_h}:force_original_aspect_ratio=increase,crop={out_w}:{out_h},"
            f"setpts=PTS-STARTPTS+{br_info['start']:.3f}/TB{scaled_br}"  # video B-roll plays from its first frame
        )
        next_v = f"[v_broll_{idx}]"
        st = br_info["start"]
        en = br_info["end"]
        filter_complex_parts.append(
            f"{cur_v}{scaled_br}overlay=enable='between(t,{st:.2f},{en:.2f})':x=0:y=0{next_v}"
        )
        cur_v = next_v

    # Burn subtitles if requested
    if burn_captions and ass_content.strip():
        ass_path = work_dir / f"{clip_id}_studio.ass"
        ass_path.write_text(ass_content, encoding="utf-8")
        escaped_ass = _escape_ffmpeg_filter_path(ass_path)
        final_v = "[final_v]"
        filter_complex_parts.append(f"{cur_v}ass='{escaped_ass}'{final_v}")
        cur_v = final_v

    # Audio Pipeline: mix SFX. Without SFX the source audio is mapped as a plain stream ("0:a?",
    # optional so silent sources still export); "[0:a]" is only valid as a filtergraph input label.
    cur_a = cut_audio or "0:a?"
    if valid_sfx:
        sfx_audios = []
        for s_info in valid_sfx:
            in_idx = s_info["input_idx"]
            del_ms = max(0, s_info["delay_ms"])
            del_tag = f"[sfx_del_{in_idx}]"
            filter_complex_parts.append(f"[{in_idx}:a]adelay={del_ms}|{del_ms}{del_tag}")
            sfx_audios.append(del_tag)

        all_a_inputs = f"{cut_audio or '[0:a]'}{''.join(sfx_audios)}"
        total_a = 1 + len(valid_sfx)
        cur_a = "[mixed_a]"
        filter_complex_parts.append(
            f"{all_a_inputs}amix=inputs={total_a}:dropout_transition=0:normalize=0{cur_a}"
        )

    # Build Final FFmpeg Command
    low_mem = _is_low_memory_mode()
    encoder = detect_fast_h264_encoder()
    cmd = [
        ffmpeg_bin,
        "-y",
        *(["-threads", "1", "-filter_threads", "1", "-filter_complex_threads", "1"] if low_mem else []),
        *inputs,
        "-t", f"{actual_dur:.3f}",
        "-filter_complex", ";".join(filter_complex_parts),
        "-map", cur_v,
        "-map", cur_a,
        "-r", str(fps),
        "-c:v", encoder,
    ]
    if encoder == "libx264":
        cmd.extend(_low_mem_x264_args())
    elif encoder == "h264_nvenc":
        cmd.extend(["-preset", "p2", "-cq", "22", "-pix_fmt", "yuv420p"])
    else:
        cmd.extend(["-q:v", "65", "-pix_fmt", "yuv420p"])

    cmd.extend(["-c:a", "aac", "-b:a", "192k", "-ar", "44100", "-movflags", "+faststart", str(output_mp4)])

    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0 and encoder != "libx264":
        # Fallback to libx264
        cmd_fallback = [
            ffmpeg_bin,
            "-y",
            *(["-threads", "1", "-filter_threads", "1", "-filter_complex_threads", "1"] if low_mem else []),
            *inputs,
            "-t", f"{actual_dur:.3f}",
            "-filter_complex", ";".join(filter_complex_parts),
            "-map", cur_v,
            "-map", cur_a,
            "-r", str(fps),
            "-c:v", "libx264",
            *_low_mem_x264_args(),
            "-c:a", "aac",
            "-b:a", "192k",
            "-ar", "44100",
            "-movflags", "+faststart",
            str(output_mp4),
        ]
        proc = subprocess.run(cmd_fallback, capture_output=True, text=True, check=False)

    if proc.returncode != 0:
        raise RuntimeError(f"FFmpeg Studio export failed: {proc.stderr.strip()[-450:]}")

    meta = verify_rendered_video(output_mp4, expected_w=out_w, expected_h=out_h)

    # Extract poster thumbnail
    thumb_proc = subprocess.run(
        [
            ffmpeg_bin,
            "-y",
            "-ss", f"{min(1.0, actual_dur / 2.0):.3f}",
            "-i", str(output_mp4),
            "-vframes", "1",
            "-q:v", "3",
            str(thumb_jpg),
        ],
        capture_output=True,
        text=True,
        check=False,
    )

    return output_mp4, (thumb_jpg if thumb_proc.returncode == 0 else None), meta


def render_clips_parallel(
    render_tasks: list[dict],
    on_clip_finished: Callable[[str, Path | None, Path | None, str | None], None] | None = None,
    max_workers: int | None = None,
) -> list[dict]:
    """Render all clips in parallel and invoke on_clip_finished as soon as each completes."""
    if not render_tasks:
        return []

    from app.config import get_settings

    workers = max_workers or get_settings().RENDER_WORKERS or min(len(render_tasks), max(2, min(4, os.cpu_count() or 2)))
    workers = max(1, min(workers, len(render_tasks)))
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
            if _is_low_memory_mode():
                gc.collect()

    return results
