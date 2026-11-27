from app.pipeline.crop import build_ffmpeg_crop_filter, compute_9_16_crop_box, smooth_crop_centers


def test_compute_9_16_crop_box_clamps_and_stays_even():
    cw, ch, x_off, y_off = compute_9_16_crop_box(1920, 1080, center_x_norm=0.0)
    assert ch == 1080
    assert cw == 608
    assert x_off == 0
    assert y_off == 0
    assert cw % 2 == 0 and ch % 2 == 0

    cw2, ch2, x_off2, _ = compute_9_16_crop_box(1920, 1080, center_x_norm=1.0)
    assert x_off2 == 1920 - cw2
    assert x_off2 % 2 == 0


def test_smooth_crop_centers_and_filter():
    noisy = [(0.0, 0.2), (2.0, 0.8), (4.0, 0.25)]
    smoothed = smooth_crop_centers(noisy, alpha=0.4)
    assert len(smoothed) == 3
    # Spike at t=2.0 should be damped toward neighbors
    assert smoothed[1][1] < 0.7

    filt = build_ffmpeg_crop_filter(1920, 1080, [(0.0, 0.5), (2.0, 0.51)])
    assert "crop=608:1080:" in filt
    assert "scale=1080:1920" in filt


def test_build_ffmpeg_crop_filter_split_mode():
    filt = build_ffmpeg_crop_filter(1920, 1080, [(0.0, 0.5)], reframe_mode="split")
    assert "vstack=inputs=2" in filt
    assert "crop=" in filt


def _eval_x(filt: str, t: float) -> float:
    """Evaluate the crop x-expression the way FFmpeg would (gte/lt return 0 or 1)."""
    expr = filt.split("'")[1]
    return eval(expr, {"gte": lambda a, b: float(a >= b), "lt": lambda a, b: float(a < b)}, {"t": t})


def test_build_ffmpeg_crop_filter_scene_cut_step():
    # When coordinates jump > 160px, the crop steps to the new framing instead of dragging a pan.
    centers = [(0.0, 0.2), (2.0, 0.8)]
    filt = build_ffmpeg_crop_filter(1920, 1080, centers)
    assert "crop=608:1080:" in filt
    x_left = 80  # 0.2 * 1920 - 608 / 2, rounded to even
    x_right = 1232  # 0.8 * 1920 - 304
    assert _eval_x(filt, 0.0) == x_right  # step applies across the whole jump window
    assert _eval_x(filt, 5.0) == x_right
    assert x_left != x_right


def test_build_ffmpeg_crop_filter_pans_smoothly_between_close_keyframes():
    filt = build_ffmpeg_crop_filter(1920, 1080, [(0.0, 0.5), (2.0, 0.52)])
    a, mid, b = _eval_x(filt, 0.0), _eval_x(filt, 1.0), _eval_x(filt, 2.0)
    assert a < mid < b


def test_long_clip_crop_expression_is_accepted_by_ffmpeg():
    """Nested if() expressions broke past ~100 keyframes (clips over ~100s); the flat form must not."""
    import subprocess

    from app.pipeline.audio import resolve_ffmpeg_binaries

    ffmpeg, _ = resolve_ffmpeg_binaries()
    centers = [(float(i), 0.3 + 0.2 * ((i // 7) % 2) + 0.001 * i) for i in range(300)]
    vf = build_ffmpeg_crop_filter(1920, 1080, centers)
    proc = subprocess.run(
        [ffmpeg, "-v", "error", "-f", "lavfi", "-i", "testsrc=size=1920x1080:rate=5:duration=1",
         "-vf", vf, "-f", "null", "-"],
        capture_output=True, text=True,
    )
    assert proc.returncode == 0, proc.stderr[-300:]
