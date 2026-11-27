from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import numpy as np
import soundfile as sf

from app.services.viral_finder import (
    chunk_transcript_windows,
    detect_audio_excitement_peaks,
    detect_viral_moments,
    find_heatmap_peaks,
)


def test_chunk_transcript_windows_20_min_overlap():
    chunks = [
        {"chunk_index": i, "start_sec": i * 300.0, "end_sec": (i + 1) * 300.0, "speaker": "S0", "text": f"c{i}"}
        for i in range(10)  # 3000s total (50 minutes)
    ]
    windows = chunk_transcript_windows(chunks, window_sec=1200.0, overlap_sec=120.0)
    assert len(windows) == 3
    # Verify overlap between window 0 and window 1
    w0_end = windows[0][-1]["end_sec"]
    w1_start = windows[1][0]["start_sec"]
    assert w1_start < w0_end


def test_detect_audio_excitement_peaks_on_synthetic_wav(tmp_path):
    sr = 16000
    duration = 8.0
    t = np.linspace(0, duration, int(sr * duration), endpoint=False)
    # Quiet baseline + loud excitement burst between 3.0s and 4.5s
    signal = 0.02 * np.sin(2 * np.pi * 220 * t)
    burst_mask = (t >= 3.0) & (t <= 4.5)
    signal[burst_mask] = 0.75 * np.sin(2 * np.pi * 440 * t[burst_mask])

    wav_path = tmp_path / "test_excitement.wav"
    sf.write(wav_path, signal, sr)

    peaks = detect_audio_excitement_peaks(wav_path, hop_sec=0.25, z_threshold=1.2)
    assert len(peaks) >= 1
    top_peak = peaks[0]
    assert 2.5 <= top_peak["start_sec"] <= 3.5
    assert 4.0 <= top_peak["end_sec"] <= 5.2


def test_find_heatmap_peaks_filters_threshold():
    heatmap = [
        {"start_sec": 0.0, "end_sec": 10.0, "value": 0.25},
        {"start_sec": 10.0, "end_sec": 20.0, "value": 0.88},
        {"start_sec": 20.0, "end_sec": 30.0, "value": 0.62},
    ]
    peaks = find_heatmap_peaks(heatmap, threshold=0.6)
    assert len(peaks) == 2
    assert peaks[0]["start_sec"] == 10.0


def test_detect_viral_moments_with_mocked_claude():
    words = [
        {"word": "Why", "start": 0.0, "end": 0.3, "speaker": "S0"},
        {"word": "most", "start": 0.35, "end": 0.7, "speaker": "S0"},
        {"word": "startups", "start": 0.75, "end": 1.3, "speaker": "S0"},
        {"word": "fail.", "start": 1.35, "end": 1.9, "speaker": "S0"},
        {"word": "Here", "start": 2.4, "end": 2.7, "speaker": "S0"},
        {"word": "is", "start": 2.75, "end": 3.0, "speaker": "S0"},
        {"word": "the", "start": 3.05, "end": 3.3, "speaker": "S0"},
        {"word": "real", "start": 3.35, "end": 3.8, "speaker": "S0"},
        {"word": "truth.", "start": 3.85, "end": 4.4, "speaker": "S0"},
        {"word": "Watch", "start": 5.0, "end": 5.5, "speaker": "S0"},
        {"word": "this", "start": 5.55, "end": 6.0, "speaker": "S0"},
        {"word": "framework!", "start": 6.05, "end": 7.0, "speaker": "S0"},
    ]
    chunks = [
        {"chunk_index": 0, "start_sec": 0.0, "end_sec": 7.0, "speaker": "S0", "text": "Why most startups fail. Here is the real truth. Watch this framework!"}
    ]

    fake_tool_block = SimpleNamespace(
        type="tool_use",
        name="submit_viral_clips",
        input={
            "clips": [
                {
                    "start_sec": 0.1,
                    "end_sec": 6.4,
                    "virality_score": 94,
                    "hook_score": 96,
                    "retention_score": 91,
                    "hook_title": "Why Most Startups Fail",
                    "reason": "Strong contrarian opening hook",
                    "broll_keywords": ["startup office", "founder coding"],
                }
            ]
        },
    )
    fake_client = MagicMock()
    fake_client.messages.create.return_value = SimpleNamespace(content=[fake_tool_block])

    with patch("anthropic.Anthropic", return_value=fake_client):
        clips = detect_viral_moments(
            chunks=chunks,
            words=words,
            audio_peaks=[{"start_sec": 2.5, "end_sec": 4.0, "z_score": 2.1}],
            heatmap_peaks=[{"start_sec": 0.0, "end_sec": 7.0, "value": 0.9}],
            clip_length_pref="<30s",
            num_clips=3,
            anthropic_api_key="sk-ant-test",
            model_name="claude-sonnet-5-5",
        )

    assert len(clips) == 1
    assert clips[0]["virality_score"] == 94
    assert clips[0]["hook_title"] == "Why Most Startups Fail"
    # Snapped to word boundaries
    assert clips[0]["start_sec"] == 0.0
    assert clips[0]["end_sec"] == 7.0
