from dataclasses import dataclass
import logging
from pathlib import Path
import subprocess

import cv2
import numpy as np

from app.pipeline.audio import resolve_ffmpeg_binaries

logger = logging.getLogger(__name__)


@dataclass
class CropKeyframe:
    time_sec: float
    center_x: float  # Normalized 0.0 .. 1.0
    kind: str  # 'face' | 'body' | 'saliency' | 'manual'
    is_scene_cut: bool = False


def compute_9_16_crop_box(src_w: int, src_h: int, center_x_norm: float = 0.5) -> tuple[int, int, int, int]:
    """
    Compute even-dimensioned 9:16 crop rectangle (crop_w, crop_h, x_offset, y_offset)
    centered horizontally around center_x_norm (0.0 .. 1.0) and clamped to frame bounds.
    """
    src_w = max(2, int(src_w))
    src_h = max(2, int(src_h))
    target_ratio = 9.0 / 16.0

    if (src_w / src_h) > target_ratio:
        crop_h = src_h - (src_h % 2)
        crop_w = int(round(crop_h * target_ratio))
        crop_w = min(src_w - (src_w % 2), crop_w - (crop_w % 2))
    else:
        crop_w = src_w - (src_w % 2)
        crop_h = int(round(crop_w / target_ratio))
        crop_h = min(src_h - (src_h % 2), crop_h - (crop_h % 2))

    crop_w = max(2, crop_w)
    crop_h = max(2, crop_h)

    clamped_norm = max(0.0, min(1.0, float(center_x_norm)))
    center_px = clamped_norm * src_w
    x_off = int(round(center_px - crop_w / 2.0))
    x_off = max(0, min(src_w - crop_w, x_off))
    x_off -= x_off % 2

    y_off = max(0, (src_h - crop_h) // 2)
    y_off -= y_off % 2
    return crop_w, crop_h, x_off, y_off


def smooth_crop_centers(samples: list[tuple[float, float]], alpha: float = 0.35) -> list[tuple[float, float]]:
    """Apply bidirectional exponential smoothing to normalized X center samples for jitter-free panning."""
    if len(samples) <= 1:
        return list(samples)

    # Forward pass
    fwd: list[tuple[float, float]] = [samples[0]]
    for t, cx in samples[1:]:
        prev_x = fwd[-1][1]
        fwd.append((t, alpha * cx + (1.0 - alpha) * prev_x))

    # Backward pass for zero-phase centering
    bwd: list[tuple[float, float]] = [fwd[-1]]
    for t, cx in reversed(fwd[:-1]):
        next_x = bwd[-1][1]
        bwd.append((t, alpha * cx + (1.0 - alpha) * next_x))
    bwd.reverse()
    return [(t, round(max(0.0, min(1.0, cx)), 4)) for t, cx in bwd]


def _extract_frames_fast(
    video_path: Path,
    start_sec: float,
    duration: float,
    sample_fps: float = 1.0,
    target_w: int = 320,
    target_h: int = 180,
) -> list[tuple[float, np.ndarray]]:
    """Fast downscaled frame extraction using FFmpeg rawvideo pipe with fallback to OpenCV."""
    frames: list[tuple[float, np.ndarray]] = []
    try:
        ffmpeg_bin, _ = resolve_ffmpeg_binaries()
        frame_bytes = target_w * target_h * 3
        cmd = [
            ffmpeg_bin,
            "-threads", "1",
            "-ss", f"{max(0.0, start_sec):.3f}",
            "-i", str(video_path),
            "-t", f"{max(0.5, duration):.3f}",
            "-vf", f"fps={sample_fps:.2f},scale={target_w}:{target_h}",
            "-f", "rawvideo",
            "-pix_fmt", "bgr24",
            "-v", "error",
            "-",
        ]
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        t = 0.0
        dt = 1.0 / max(0.1, sample_fps)
        while True:
            buf = proc.stdout.read(frame_bytes)
            if len(buf) < frame_bytes:
                break
            mat = np.frombuffer(buf, dtype=np.uint8).reshape((target_h, target_w, 3))
            frames.append((round(t, 2), mat))
            t += dt
        proc.stdout.close()
        proc.wait()
    except Exception as exc:
        logger.debug("FFmpeg fast extraction fallback to cv2 (%s)", exc)

    if not frames:
        # Fallback to OpenCV
        cap = cv2.VideoCapture(str(video_path))
        if cap.isOpened():
            try:
                t = 0.0
                step = 1.0 / max(0.1, sample_fps)
                while t <= duration:
                    cap.set(cv2.CAP_PROP_POS_MSEC, (start_sec + t) * 1000.0)
                    ok, frame = cap.read()
                    if not ok or frame is None:
                        break
                    small = cv2.resize(frame, (target_w, target_h), interpolation=cv2.INTER_AREA)
                    frames.append((round(t, 2), small))
                    t += step
            finally:
                cap.release()

    return frames


def detect_scene_aware_crop_path(
    video_path: Path,
    start_sec: float,
    end_sec: float,
    reframe_mode: str = "single",
    sample_fps: float = 1.0,
    downscale_width: int = 320,
    manual_center_x: float = 0.5,
) -> list[tuple[float, float]]:
    """
    Intelligent subject-aware reframing engine:
    1) Detects scene cuts using color histogram correlation shifts (<0.50).
    2) In each scene, tracks subjects using Frontal Face -> Profile Face -> Upper Body -> Saliency.
    3) Applies moving-average smoothing strictly WITHIN each scene.
    4) Resets camera position immediately on scene cuts (no awkward transition pans).
    5) Respects 8-10% safe edge margins to avoid cutting off subjects.
    """
    duration = max(0.5, end_sec - start_sec)
    if reframe_mode == "manual":
        return [(0.0, float(max(0.0, min(1.0, manual_center_x))))]

    # Load Haar cascade detectors safely
    cascade_face = None
    cascade_profile = None
    cascade_body = None
    data_mod = getattr(cv2, "data", None)
    cascade_cls = getattr(cv2, "CascadeClassifier", None)
    if cascade_cls and data_mod:
        haars = Path(data_mod.haarcascades)
        face_p = haars / "haarcascade_frontalface_default.xml"
        prof_p = haars / "haarcascade_profileface.xml"
        body_p = haars / "haarcascade_upperbody.xml"
        if face_p.exists():
            cascade_face = cascade_cls(str(face_p))
        if prof_p.exists():
            cascade_profile = cascade_cls(str(prof_p))
        if body_p.exists():
            cascade_body = cascade_cls(str(body_p))

    frames = _extract_frames_fast(
        video_path=video_path,
        start_sec=start_sec,
        duration=duration,
        sample_fps=sample_fps,
        target_w=downscale_width,
        target_h=int(downscale_width * 9 / 16) if downscale_width > 0 else 180,
    )

    if not frames:
        return [(0.0, 0.5)]

    raw_keyframes: list[CropKeyframe] = []
    prev_hist = None

    for t, frame in frames:
        h, w = frame.shape[:2]
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)

        # 1. Scene Cut Detection
        hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
        hist = cv2.calcHist([hsv], [0, 1], None, [8, 8], [0, 180, 0, 256])
        cv2.normalize(hist, hist, 0, 1, cv2.NORM_MINMAX)
        is_scene_cut = False
        if prev_hist is not None:
            corr = cv2.compareHist(prev_hist, hist, cv2.HISTCMP_CORREL)
            if corr < 0.50:
                is_scene_cut = True
        prev_hist = hist

        # 2. Multi-feature Subject Detection
        cx = 0.5
        kind = "center"

        # Try Frontal Face
        faces = cascade_face.detectMultiScale(gray, 1.15, 3, minSize=(20, 20)) if cascade_face else ()
        if len(faces) == 0 and cascade_profile:
            faces = cascade_profile.detectMultiScale(gray, 1.15, 3, minSize=(20, 20))

        if len(faces) > 0:
            # Pick largest face
            fx, fy, fw, fh = max(faces, key=lambda b: b[2] * b[3])
            cx = (fx + fw / 2.0) / float(w)
            kind = "face"
        elif cascade_body:
            bodies = cascade_body.detectMultiScale(gray, 1.15, 2, minSize=(25, 25))
            if len(bodies) > 0:
                bx, by, bw, bh = max(bodies, key=lambda b: b[2] * b[3])
                cx = (bx + bw / 2.0) / float(w)
                kind = "body"
            else:
                # 3. Motion / Visual Saliency edge centroid
                edges = cv2.Canny(gray, 80, 180)
                col_sums = edges.sum(axis=0)
                if col_sums.sum() > 0:
                    cx = float(np.average(np.arange(w), weights=col_sums)) / float(w)
                    kind = "saliency"
        else:
            edges = cv2.Canny(gray, 80, 180)
            col_sums = edges.sum(axis=0)
            if col_sums.sum() > 0:
                cx = float(np.average(np.arange(w), weights=col_sums)) / float(w)
                kind = "saliency"

        # Clamp normalized center to safe region (0.18 .. 0.82)
        cx = max(0.18, min(0.82, float(cx)))
        raw_keyframes.append(CropKeyframe(time_sec=t, center_x=cx, kind=kind, is_scene_cut=is_scene_cut))

    # 3. Group keyframes into discrete scene segments and smooth within each scene
    scene_segments: list[list[CropKeyframe]] = []
    current_segment: list[CropKeyframe] = []

    for kf in raw_keyframes:
        if kf.is_scene_cut and current_segment:
            scene_segments.append(current_segment)
            current_segment = []
        current_segment.append(kf)
    if current_segment:
        scene_segments.append(current_segment)

    # 4. Smooth centers strictly within each scene; cut instantly on scene transitions
    final_centers: list[tuple[float, float]] = []
    for segment in scene_segments:
        times_and_cxs = [(kf.time_sec, kf.center_x) for kf in segment]
        smoothed_seg = smooth_crop_centers(times_and_cxs, alpha=0.35)
        final_centers.extend(smoothed_seg)

    if not final_centers:
        return [(0.0, 0.5)]

    return final_centers


def detect_smoothed_crop_path(
    video_path: Path,
    start_sec: float,
    end_sec: float,
    sample_interval_sec: float = 1.0,
    downscale_width: int = 320,
) -> list[tuple[float, float]]:
    """Backwards-compatible wrapper delegating to scene-aware reframing engine."""
    sample_fps = 1.0 / max(0.2, sample_interval_sec)
    return detect_scene_aware_crop_path(
        video_path=video_path,
        start_sec=start_sec,
        end_sec=end_sec,
        reframe_mode="single",
        sample_fps=sample_fps,
        downscale_width=downscale_width,
    )


def build_ffmpeg_crop_filter(
    src_w: int,
    src_h: int,
    smoothed_centers: list[tuple[float, float]],
    out_w: int = 1080,
    out_h: int = 1920,
    reframe_mode: str = "single",
) -> str:
    """
    Build FFmpeg crop + scale filter string from smoothed crop keyframes.
    Supports Single Speaker, Two-Speaker Split, Gaming, Sports, and Manual.
    """
    # The returned graph has exactly one unlabeled input and output, so it works both as `-vf`
    # and after a `[0:v]` label inside `-filter_complex`, and callers may append `,ass=...`.
    if reframe_mode == "split":
        # Two-speaker split: left half of the frame on top, right half below.
        half_h = (out_h // 2) - ((out_h // 2) % 2)
        split_h = src_h - (src_h % 2)
        split_w = int(round(split_h * (out_w / float(half_h))))
        split_w = min(src_w - (src_w % 2), split_w - (split_w % 2))
        x_right = max(0, src_w - split_w)
        return (
            f"split=2[sf_l][sf_r];"
            f"[sf_l]crop={split_w}:{split_h}:0:0,scale={out_w}:{half_h}:flags=bilinear[sf_top];"
            f"[sf_r]crop={split_w}:{split_h}:{x_right}:0,scale={out_w}:{half_h}:flags=bilinear[sf_bot];"
            f"[sf_top][sf_bot]vstack=inputs=2,scale={out_w}:{out_h},setsar=1"
        )

    if reframe_mode == "fit":
        # Whole frame visible (screens, gameplay, slides) over a blurred fill of itself.
        return (
            f"split=2[sf_bg][sf_fg];"
            f"[sf_bg]scale={out_w}:{out_h}:force_original_aspect_ratio=increase,crop={out_w}:{out_h},boxblur=20:2[sf_bgb];"
            f"[sf_fg]scale={out_w}:{out_h}:force_original_aspect_ratio=decrease[sf_fgs];"
            f"[sf_bgb][sf_fgs]overlay=(W-w)/2:(H-h)/2,setsar=1"
        )

    if not smoothed_centers:
        smoothed_centers = [(0.0, 0.5)]

    # Compute crop box geometry for 9:16 target
    target_ratio = float(out_w) / float(out_h)
    if (src_w / src_h) > target_ratio:
        crop_h = src_h - (src_h % 2)
        crop_w = int(round(crop_h * target_ratio))
        crop_w = min(src_w - (src_w % 2), crop_w - (crop_w % 2))
    else:
        crop_w = src_w - (src_w % 2)
        crop_h = int(round(crop_w / target_ratio))
        crop_h = min(src_h - (src_h % 2), crop_h - (crop_h % 2))

    crop_w = max(2, crop_w - (crop_w % 2))
    crop_h = max(2, crop_h - (crop_h % 2))
    y_off = max(0, (src_h - crop_h) // 2)
    y_off -= y_off % 2

    # Map each smoothed normalized center to pixel X offset
    def _x_off_for_norm(norm_x: float) -> int:
        center_px = float(norm_x) * src_w
        x = int(round(center_px - crop_w / 2.0))
        x = max(0, min(src_w - crop_w, x))
        return x - (x % 2)

    xs = [_x_off_for_norm(cx) for _, cx in smoothed_centers]

    # If completely static or single sample
    if len(xs) <= 1 or max(xs) == min(xs):
        return f"crop={crop_w}:{crop_h}:{xs[0]}:{y_off},scale={out_w}:{out_h}:flags=bilinear,setsar=1"

    # Piecewise expression over t (clip-relative seconds), written as a FLAT sum of half-open windows:
    #   lt(t,T0)*X0 + gte(t,T0)*lt(t,T1)*(lerp) + ... + gte(t,Tn)*Xn
    # The old nested if(...if(...)) form hit FFmpeg's expression depth limit (~100 levels), so face-tracked
    # clips longer than ~100s (one keyframe per second) failed to render. A flat sum has constant depth.
    keyframes = sorted(
        ((round(float(t), 2), _x_off_for_norm(cx)) for t, cx in smoothed_centers), key=lambda k: k[0]
    )
    terms: list[str] = [f"lt(t,{keyframes[0][0]:.2f})*{keyframes[0][1]}"]
    for (t0, x0), (t1, x1) in zip(keyframes, keyframes[1:]):
        if t1 <= t0:
            continue
        # A sudden jump between adjacent samples (>160px) is a cut: step to the new framing, don't pan.
        if x1 == x0 or abs(x1 - x0) > 160:
            value = f"{x1 if abs(x1 - x0) > 160 else x0}"
        else:
            value = f"({x0}+({x1 - x0})*(t-{t0:.2f})/{(t1 - t0):.2f})"
        terms.append(f"gte(t,{t0:.2f})*lt(t,{t1:.2f})*{value}")
    terms.append(f"gte(t,{keyframes[-1][0]:.2f})*{keyframes[-1][1]}")
    x_expr = "+".join(terms)
    return f"crop={crop_w}:{crop_h}:'{x_expr}':{y_off},scale={out_w}:{out_h}:flags=bilinear,setsar=1"


def build_caption_mask_filter(src_h: int, band: tuple[float, float]) -> str:
    """
    Blur a full-width horizontal band of the SOURCE frame (burned-in captions) before reframing.
    `band` is (top, bottom) as fractions of frame height, from detect_burned_caption_band.
    Returns a filtergraph with one unlabeled input and output, so it can be chained before a crop graph.
    """
    y0 = max(0, int(band[0] * src_h))
    y1 = min(src_h, int(round(band[1] * src_h)))
    by = y0 - (y0 % 2)
    bh = max(8, y1 - by)
    bh -= bh % 2
    bh = min(bh, src_h - by - ((src_h - by) % 2))
    luma = max(1, min(24, bh // 2 - 1))
    chroma = max(1, min(12, bh // 4 - 1))
    return (
        f"split=2[cm_a][cm_b];"
        f"[cm_b]crop=iw:{bh}:0:{by},"
        f"boxblur=luma_radius={luma}:luma_power=3:chroma_radius={chroma}:chroma_power=3[cm_bl];"
        f"[cm_a][cm_bl]overlay=0:{by}"
    )
