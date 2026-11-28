"""
Gaming layout: streamer facecam stacked above the gameplay (9:16).

The facecam is found as faces that stay in the same place across the clip (a fixed overlay, usually
in a corner), while faces inside the gameplay move around and are ignored.
"""
from dataclasses import dataclass
import logging
from pathlib import Path

import cv2

from app.pipeline.crop import _extract_frames_fast

logger = logging.getLogger(__name__)

Box = tuple[int, int, int, int]  # x, y, w, h in pixels
Rect = tuple[float, float, float, float]  # x0, y0, x1, y1 as fractions of the frame


@dataclass
class _Cluster:
    cx: float
    cy: float
    boxes: list[Box]
    frames: set[int]

    def add(self, box: Box, frame_idx: int, fw: int, fh: int) -> None:
        self.boxes.append(box)
        self.frames.add(frame_idx)
        n = len(self.boxes)
        x, y, w, h = box
        self.cx += ((x + w / 2) / fw - self.cx) / n
        self.cy += ((y + h / 2) / fh - self.cy) / n


def _median(values: list[float]) -> float:
    s = sorted(values)
    return s[len(s) // 2]


def facecam_rect_from_detections(
    faces_per_frame: list[list[Box]],
    frame_w: int,
    frame_h: int,
    min_presence: float = 0.4,
) -> Rect | None:
    """
    Turn per-frame face detections into the facecam rectangle (fractions), or None if no face stays put.
    A face counts as part of the facecam when it appears at the same spot in >= min_presence of frames.
    Neighbouring persistent faces (two streamers sharing one cam) are merged into one rectangle.
    """
    n = len(faces_per_frame)
    if n < 3:
        return None
    clusters: list[_Cluster] = []
    for idx, faces in enumerate(faces_per_frame):
        for box in faces:
            x, y, w, h = box
            cx, cy = (x + w / 2) / frame_w, (y + h / 2) / frame_h
            # Streamers move their heads inside the cam, so "same place" is a generous neighbourhood.
            match = next((c for c in clusters if abs(c.cx - cx) < 0.10 and abs(c.cy - cy) < 0.12), None)
            if match is None:
                clusters.append(_Cluster(cx, cy, [box], {idx}))
            else:
                match.add(box, idx, frame_w, frame_h)

    need = max(3, int(round(min_presence * n)))
    persistent = [c for c in clusters if len(c.frames) >= need]
    if not persistent:
        return None

    # Median box per persistent face, then merge faces that sit next to each other (one shared cam).
    faces = []
    for c in persistent:
        xs, ys, ws, hs = zip(*c.boxes)
        faces.append((_median(list(xs)), _median(list(ys)), _median(list(ws)), _median(list(hs)), len(c.frames)))
    faces.sort(key=lambda f: -f[4])
    anchor = faces[0]
    group = [anchor]
    for f in faces[1:]:
        gap = max(f[0] - (anchor[0] + anchor[2]), anchor[0] - (f[0] + f[2]), 0)
        if gap < 2.0 * max(anchor[2], f[2]) and abs((f[1] + f[3] / 2) - (anchor[1] + anchor[3] / 2)) < 1.5 * anchor[3]:
            group.append(f)

    fw = _median([f[2] for f in group])
    fh = _median([f[3] for f in group])
    x0 = min(f[0] for f in group) - 0.6 * fw
    x1 = max(f[0] + f[2] for f in group) + 0.6 * fw
    y0 = min(f[1] for f in group) - 0.7 * fh
    y1 = max(f[1] + f[3] for f in group) + 1.6 * fh  # include shoulders / headset

    # Facecams hug the frame edges: snap to an edge when we are already close to it.
    snap_x, snap_y = 0.12 * frame_w, 0.06 * frame_h
    x0 = 0.0 if x0 < snap_x else x0
    y0 = 0.0 if y0 < snap_y else y0
    x1 = float(frame_w) if x1 > frame_w - snap_x else x1
    y1 = float(frame_h) if y1 > frame_h - snap_y else y1
    x0, y0 = max(0.0, x0), max(0.0, y0)
    x1, y1 = min(float(frame_w), x1), min(float(frame_h), y1)

    rect = (x0 / frame_w, y0 / frame_h, x1 / frame_w, y1 / frame_h)
    area = (rect[2] - rect[0]) * (rect[3] - rect[1])
    if area > 0.5 or area < 0.005:
        return None  # a full-frame camera (not an overlay) or a speck: not a facecam
    return rect


def _load_cascades() -> list:
    cascade_cls = getattr(cv2, "CascadeClassifier", None)
    data_mod = getattr(cv2, "data", None)
    if not cascade_cls or not data_mod:
        return []
    out = []
    for name in ("haarcascade_frontalface_default.xml", "haarcascade_profileface.xml"):
        path = Path(data_mod.haarcascades) / name
        if path.exists():
            out.append(cascade_cls(str(path)))
    return out


def detect_facecam_region(video_path: Path, start_sec: float, end_sec: float, max_frames: int = 14) -> Rect | None:
    """Find the streamer facecam in the source clip as (x0, y0, x1, y1) fractions, or None."""
    duration = max(1.0, end_sec - start_sec)
    w, h = 640, 360
    frames = _extract_frames_fast(
        video_path=video_path, start_sec=start_sec, duration=duration,
        sample_fps=min(1.0, max_frames / duration), target_w=w, target_h=h,
    )[:max_frames]
    cascades = _load_cascades()
    if not frames or not cascades:
        return None
    per_frame: list[list[Box]] = []
    for _, frame in frames:
        gray = cv2.equalizeHist(cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY))
        mirrored = cv2.flip(gray, 1)
        candidates: list[Box] = []
        for cascade in cascades:
            for (x, y, fw, fh) in cascade.detectMultiScale(gray, 1.08, 4, minSize=(18, 18)):
                candidates.append((int(x), int(y), int(fw), int(fh)))
            # The profile detector only sees faces turned one way; run it on the mirror image too.
            for (x, y, fw, fh) in cascade.detectMultiScale(mirrored, 1.08, 4, minSize=(18, 18)):
                candidates.append((int(w - x - fw), int(y), int(fw), int(fh)))
        found: list[Box] = []
        for box in candidates:
            # Several detectors often fire on the same face: keep one box per face.
            if not any(abs(box[0] - b[0]) < b[2] * 0.5 and abs(box[1] - b[1]) < b[3] * 0.5 for b in found):
                found.append(box)
        per_frame.append(found)
    return facecam_rect_from_detections(per_frame, w, h)


def build_gaming_filter(src_w: int, src_h: int, cam: Rect, out_w: int = 1080, out_h: int = 1920) -> str:
    """
    Facecam on top, gameplay below. The cam keeps its own aspect (filling the width), taking 28-45% of
    the height; the gameplay is a centred crop that fills the rest. One unlabeled input and output.
    """
    cx0, cy0 = int(cam[0] * src_w), int(cam[1] * src_h)
    cw = max(16, int((cam[2] - cam[0]) * src_w))
    ch = max(16, int((cam[3] - cam[1]) * src_h))
    cx0, cy0 = cx0 - cx0 % 2, cy0 - cy0 % 2
    cw, ch = min(cw - cw % 2, src_w - cx0), min(ch - ch % 2, src_h - cy0)

    top_h = int(out_w * ch / cw)
    top_h = max(int(0.28 * out_h), min(int(0.45 * out_h), top_h))
    top_h -= top_h % 2
    bot_h = out_h - top_h

    play_h = src_h - src_h % 2
    play_w = min(src_w - src_w % 2, int(play_h * out_w / bot_h))
    play_w -= play_w % 2
    # Centre the gameplay crop, but slide it away from the facecam when it would overlap (the streamer
    # would otherwise appear twice) and there is room on the other side.
    play_x = max(0, (src_w - play_w) // 2)
    cam_x1 = cx0 + cw
    cam_mid = cx0 + cw / 2
    if cam_mid < 0.4 * src_w and play_x < cam_x1:  # cam on the left: push gameplay right
        play_x = min(cam_x1, src_w - play_w)
    elif cam_mid > 0.6 * src_w and play_x + play_w > cx0:  # cam on the right: push gameplay left
        play_x = max(0, cx0 - play_w)
    play_x -= play_x % 2
    return (
        f"split=2[gm_cam][gm_play];"
        f"[gm_cam]crop={cw}:{ch}:{cx0}:{cy0},"
        f"scale={out_w}:{top_h}:force_original_aspect_ratio=increase,crop={out_w}:{top_h}[gm_top];"
        f"[gm_play]crop={play_w}:{play_h}:{play_x}:0,scale={out_w}:{bot_h}[gm_bot];"
        f"[gm_top][gm_bot]vstack=inputs=2,setsar=1"
    )
