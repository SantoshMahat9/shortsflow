import logging
from pathlib import Path

import cv2

logger = logging.getLogger(__name__)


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


def detect_smoothed_crop_path(
    video_path: Path,
    start_sec: float,
    end_sec: float,
    sample_interval_sec: float = 2.0,
    downscale_width: int = 320,
) -> list[tuple[float, float]]:
    """
    Sample frames every 2s downscaled to 320px width, detect faces, and return a smoothed
    list of (relative_sec, center_x_norm) keyframes.
    """
    cascade_cls = getattr(cv2, "CascadeClassifier", None)
    data_mod = getattr(cv2, "data", None)
    if cascade_cls is None or data_mod is None:
        logger.warning("OpenCV CascadeClassifier unavailable; using centered 9:16 crop.")
        return [(0.0, 0.5)]

    cascade_path = str(Path(data_mod.haarcascades) / "haarcascade_frontalface_default.xml")
    detector = cascade_cls(cascade_path)
    if detector.empty():
        return [(0.0, 0.5)]

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return [(0.0, 0.5)]

    samples: list[tuple[float, float]] = []
    try:
        duration = max(0.5, end_sec - start_sec)
        t = 0.0
        last_center = 0.5
        while t <= duration:
            cap.set(cv2.CAP_PROP_POS_MSEC, (start_sec + t) * 1000.0)
            ok, frame = cap.read()
            if not ok or frame is None:
                break

            h, w = frame.shape[:2]
            if w > downscale_width:
                scale = downscale_width / float(w)
                small = cv2.resize(frame, (downscale_width, max(2, int(h * scale))), interpolation=cv2.INTER_AREA)
            else:
                small = frame

            gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
            faces = detector.detectMultiScale(gray, scaleFactor=1.15, minNeighbors=4, minSize=(24, 24))
            if len(faces) > 0:
                # Focus on largest detected face
                fx, fy, fw, fh = max(faces, key=lambda b: b[2] * b[3])
                last_center = (fx + fw / 2.0) / float(small.shape[1])

            samples.append((round(t, 2), float(last_center)))
            t += sample_interval_sec
    except Exception as exc:
        logger.debug("Face detection fallback to center (%s)", exc)
    finally:
        cap.release()

    if not samples:
        return [(0.0, 0.5)]
    return smooth_crop_centers(samples)


def build_ffmpeg_crop_filter(
    src_w: int,
    src_h: int,
    smoothed_centers: list[tuple[float, float]],
    out_w: int = 1080,
    out_h: int = 1920,
) -> str:
    """Build FFmpeg crop + scale filter string from smoothed crop keyframes."""
    if not smoothed_centers:
        smoothed_centers = [(0.0, 0.5)]

    avg_center = sum(c[1] for c in smoothed_centers) / len(smoothed_centers)
    crop_w, crop_h, default_x, y_off = compute_9_16_crop_box(src_w, src_h, avg_center)

    # Check if face moved significantly; if <=35px span, static crop is faster & cleaner
    xs = [compute_9_16_crop_box(src_w, src_h, cx)[2] for _, cx in smoothed_centers]
    if len(xs) <= 1 or (max(xs) - min(xs)) <= 35:
        return f"crop={crop_w}:{crop_h}:{default_x}:{y_off},scale={out_w}:{out_h}:flags=bilinear,setsar=1"

    # Piecewise-linear interpolation expression over t (relative clip seconds)
    expr_parts: list[str] = []
    for idx in range(len(smoothed_centers) - 1):
        t0, cx0 = smoothed_centers[idx]
        t1, cx1 = smoothed_centers[idx + 1]
        x0 = compute_9_16_crop_box(src_w, src_h, cx0)[2]
        x1 = compute_9_16_crop_box(src_w, src_h, cx1)[2]
        dt = max(0.01, t1 - t0)
        lerp = f"({x0}+({x1}-{x0})*(t-{t0:.2f})/{dt:.2f})"
        expr_parts.append(f"if(between(t,{t0:.2f},{t1:.2f}),{lerp},")

    last_x = xs[-1]
    x_expr = "".join(expr_parts) + str(last_x) + (")" * len(expr_parts))
    return f"crop={crop_w}:{crop_h}:'{x_expr}':{y_off},scale={out_w}:{out_h}:flags=bilinear,setsar=1"
