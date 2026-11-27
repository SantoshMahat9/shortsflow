from app.services.viral_finder import select_non_overlapping_clips, snap_to_sentence_pauses


def _sample_words():
    # Two sentences separated by a 0.6s pause, then a third sentence after 0.5s pause
    return [
        {"word": "Here", "start": 0.20, "end": 0.50, "speaker": "SPEAKER_00"},
        {"word": "is", "start": 0.55, "end": 0.70, "speaker": "SPEAKER_00"},
        {"word": "the", "start": 0.72, "end": 0.90, "speaker": "SPEAKER_00"},
        {"word": "secret.", "start": 0.95, "end": 1.40, "speaker": "SPEAKER_00"},
        {"word": "Nobody", "start": 2.00, "end": 2.40, "speaker": "SPEAKER_00"},
        {"word": "ever", "start": 2.45, "end": 2.80, "speaker": "SPEAKER_00"},
        {"word": "talks", "start": 2.85, "end": 3.30, "speaker": "SPEAKER_00"},
        {"word": "about", "start": 3.35, "end": 3.80, "speaker": "SPEAKER_00"},
        {"word": "pricing", "start": 3.85, "end": 4.40, "speaker": "SPEAKER_00"},
        {"word": "mistakes!", "start": 4.45, "end": 5.10, "speaker": "SPEAKER_00"},
        {"word": "And", "start": 5.60, "end": 5.85, "speaker": "SPEAKER_00"},
        {"word": "that", "start": 5.90, "end": 6.20, "speaker": "SPEAKER_00"},
        {"word": "costs", "start": 6.25, "end": 6.70, "speaker": "SPEAKER_00"},
        {"word": "millions.", "start": 6.75, "end": 7.50, "speaker": "SPEAKER_00"},
    ]


def test_snap_to_sentence_pauses_never_cuts_mid_word():
    words = _sample_words()
    # Raw timestamps intentionally fall inside "Nobody" (2.15) and inside "mistakes!" (4.70)
    snapped_s, snapped_e = snap_to_sentence_pauses(
        start_sec=2.15,
        end_sec=4.70,
        words=words,
        min_duration=2.5,
        max_duration=10.0,
    )
    assert snapped_s == 2.00
    assert snapped_e == 5.10


def test_snap_respects_min_and_max_duration():
    words = _sample_words()
    snapped_s, snapped_e = snap_to_sentence_pauses(
        start_sec=0.30,
        end_sec=2.30,
        words=words,
        min_duration=4.5,
        max_duration=7.0,
    )
    assert snapped_s == 0.20
    assert (snapped_e - snapped_s) >= 4.5
    assert snapped_e in (5.10, 7.50)


def test_select_non_overlapping_clips_deduplicates_and_ranks():
    candidates = [
        {"start_sec": 10.0, "end_sec": 40.0, "virality_score": 92, "hook_title": "A"},
        {"start_sec": 12.0, "end_sec": 42.0, "virality_score": 88, "hook_title": "A-overlap"},
        {"start_sec": 50.0, "end_sec": 80.0, "virality_score": 85, "hook_title": "B"},
        {"start_sec": 90.0, "end_sec": 120.0, "virality_score": 79, "hook_title": "C"},
    ]
    selected = select_non_overlapping_clips(candidates, num_clips=3)
    assert [c["hook_title"] for c in selected] == ["A", "B", "C"]
    assert [c["rank"] for c in selected] == [1, 2, 3]
