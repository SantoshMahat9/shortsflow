from app.pipeline.moments import (
    select_non_overlapping_moments,
    snap_to_sentence_pauses,
    split_transcript_windows,
)


def test_snap_to_sentence_pauses():
    words = [
        {"word": "First", "start": 0.0, "end": 0.4},
        {"word": "sentence.", "start": 0.45, "end": 1.0},
        {"word": "Second", "start": 1.6, "end": 2.0},
        {"word": "amazing", "start": 2.05, "end": 2.5},
        {"word": "point!", "start": 2.55, "end": 3.2},
        {"word": "Third", "start": 3.8, "end": 4.2},
        {"word": "sentence.", "start": 4.25, "end": 5.0},
    ]
    s, e = snap_to_sentence_pauses(1.75, 3.0, words, min_dur=1.2, max_dur=4.0)
    assert s == 1.6
    assert e == 3.2


def test_select_non_overlapping_and_windows():
    segs = [{"start": i * 250.0, "end": (i + 1) * 250.0, "text": f"s{i}"} for i in range(8)]
    windows = split_transcript_windows(segs, window_sec=900.0, overlap_sec=90.0)
    assert len(windows) >= 2

    cands = [
        {"start_sec": 0.0, "end_sec": 35.0, "virality_score": 95, "title": "Top"},
        {"start_sec": 5.0, "end_sec": 40.0, "virality_score": 89, "title": "Dup"},
        {"start_sec": 60.0, "end_sec": 95.0, "virality_score": 84, "title": "Second"},
    ]
    picked = select_non_overlapping_moments(cands, num_clips=2)
    assert [p["title"] for p in picked] == ["Top", "Second"]
    assert [p["rank"] for p in picked] == [1, 2]
