import json
import logging
from pathlib import Path
import re
import subprocess
from typing import Any

logger = logging.getLogger(__name__)


def detect_audio_excitement_peaks(
    audio_wav_path: Path,
    hop_sec: float = 0.5,
    z_threshold: float = 1.3,
) -> list[dict[str, Any]]:
    """
    Detect RMS audio excitement spikes (laughter, cheering, loud emphasis)
    using librosa or numpy RMS analysis on 16kHz mono audio.
    """
    if not audio_wav_path.exists():
        return []

    try:
        import librosa
        import numpy as np

        y, sr = librosa.load(str(audio_wav_path), sr=16000, mono=True)
        hop_length = int(sr * hop_sec)
        frame_length = hop_length * 2

        rms = librosa.feature.rms(y=y, frame_length=frame_length, hop_length=hop_length)[0]
        if len(rms) == 0:
            return []

        mean_rms = float(np.mean(rms))
        std_rms = float(np.std(rms))
        if std_rms <= 1e-6:
            return []

        z_scores = (rms - mean_rms) / std_rms
        times = librosa.frames_to_time(np.arange(len(rms)), sr=sr, hop_length=hop_length)

        spikes: list[dict[str, Any]] = []
        for t, z, energy in zip(times, z_scores, rms):
            if z >= z_threshold:
                spikes.append({
                    "timestamp": round(float(t), 2),
                    "z_score": round(float(z), 2),
                    "energy": round(float(energy), 4),
                })
        return spikes
    except Exception as exc:
        logger.debug("Audio excitement detection skipped: %s", exc)
        return []


def extract_youtube_replay_heatmap(youtube_url: str) -> list[dict[str, float]]:
    """
    Fetch public viewer retention heatmap points for YouTube videos via yt-dlp --dump-json.
    Returns list of {'start_time': ..., 'end_time': ..., 'value': ...} normalized [0.0 - 1.0].
    """
    if not youtube_url or "youtube.com" not in youtube_url and "youtu.be" not in youtube_url:
        return []

    try:
        cmd = [
            "yt-dlp",
            "--dump-json",
            "--no-playlist",
            "--skip-download",
            youtube_url,
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=25, check=False)
        if res.returncode != 0 or not res.stdout.strip():
            return []

        data = json.loads(res.stdout.splitlines()[0])
        heatmap = data.get("heatmap") or []
        points: list[dict[str, float]] = []
        for item in heatmap:
            points.append({
                "start_time": float(item.get("start_time", 0.0)),
                "end_time": float(item.get("end_time", 0.0)),
                "value": float(item.get("value", 0.0)),
            })
        return points
    except Exception as exc:
        logger.debug("YouTube heatmap extraction skipped: %s", exc)
        return []
