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


def test_build_ffmpeg_crop_filter_scene_cut_step():
    # When coordinates jump > 160px, expression should generate a step cut instead of dragging lerp
    centers = [(0.0, 0.2), (2.0, 0.8)]
    filt = build_ffmpeg_crop_filter(1920, 1080, centers)
    assert "crop=608:1080:" in filt
    assert "between(t," in filt
