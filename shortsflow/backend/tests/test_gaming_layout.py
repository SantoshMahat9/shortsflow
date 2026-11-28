"""Gaming layout: find the streamer facecam (faces that stay put) and stack it over the gameplay."""
import subprocess

from app.pipeline.audio import resolve_ffmpeg_binaries
from app.pipeline.gaming import build_gaming_filter, facecam_rect_from_detections

W, H = 640, 360


def test_fixed_facecam_is_found_and_snapped_to_corner():
    # Streamer face jitters around (40, 250) every frame; one NPC face wanders across the gameplay.
    frames = []
    for i in range(12):
        frames.append([(40 + (i % 3) * 4, 250 + (i % 2) * 3, 40, 40), (100 + i * 40, 60 + i * 10, 30, 30)])
    rect = facecam_rect_from_detections(frames, W, H)
    assert rect is not None
    x0, y0, x1, y1 = rect
    assert x0 == 0.0 and y1 == 1.0  # snapped into the bottom-left corner
    assert 0.12 < x1 < 0.35 and 0.4 < y0 < 0.75


def test_two_streamers_sharing_a_cam_are_merged():
    frames = [[(30, 240, 40, 40), (110, 245, 40, 40)] for _ in range(10)]
    x0, _, x1, _ = facecam_rect_from_detections(frames, W, H)
    assert x0 == 0.0 and x1 * W > 150  # both faces inside one rectangle


def test_no_facecam_when_faces_keep_moving_or_are_rare():
    moving = [[(20 + i * 50, 30 + i * 25, 40, 40)] for i in range(10)]
    assert facecam_rect_from_detections(moving, W, H) is None
    rare = [[(40, 250, 40, 40)] if i < 2 else [] for i in range(12)]
    assert facecam_rect_from_detections(rare, W, H) is None


def test_full_frame_camera_is_not_a_facecam():
    talking_head = [[(220, 60, 200, 200)] for _ in range(10)]
    assert facecam_rect_from_detections(talking_head, W, H) is None


def test_gaming_filter_renders_vertical_stack():
    ffmpeg, _ = resolve_ffmpeg_binaries()
    vf = build_gaming_filter(1920, 1080, (0.0, 0.5, 0.45, 1.0))
    out = subprocess.run(
        [ffmpeg, "-v", "info", "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=5:duration=1",
         "-vf", vf + ",showinfo", "-f", "null", "-"],
        capture_output=True, text=True,
    )
    assert out.returncode == 0, out.stderr[-300:]
    assert "s:1080x1920" in out.stderr  # showinfo reports the output frame size


def test_gameplay_crop_slides_away_from_corner_facecam():
    import re

    def play_x(cam):
        vf = build_gaming_filter(1920, 1080, cam)
        w, h, x = map(int, re.search(r"\[gm_play\]crop=(\d+):(\d+):(\d+):0", vf).groups())
        return w, x

    w, x = play_x((0.0, 0.5, 0.3, 1.0))  # left-corner cam ends at x=576
    assert x >= 576 and x + w <= 1920
    w, x = play_x((0.7, 0.5, 1.0, 1.0))  # right-corner cam starts at x=1344
    assert x + w <= 1344
    w, x = play_x((0.3, 0.0, 0.7, 0.3))  # centred top cam: gameplay stays centred
    assert abs((x + w / 2) - 960) <= 2


def test_left_cam_not_touching_edge_still_avoids_gameplay_and_snaps():
    import re

    frames = [[(70, 240, 40, 40), (150, 245, 40, 40)] for _ in range(10)]  # face starts 70px in
    rect = facecam_rect_from_detections(frames, W, H)
    assert rect[0] == 0.0  # pulled into the left edge
    vf = build_gaming_filter(1920, 1080, (0.04, 0.5, 0.35, 1.0))
    w, _, x = map(int, re.search(r"\[gm_play\]crop=(\d+):(\d+):(\d+):0", vf).groups())
    assert x >= int(0.35 * 1920) - 2
