import math
from pathlib import Path
import struct
import subprocess
import wave

from app.pipeline.audio import resolve_ffmpeg_binaries


def generate_sfx_wav(sfx_type: str, out_path: Path) -> Path:
    """
    Generates a high-quality 44.1kHz 16-bit mono WAV sound effect dynamically.
    Supported types: 'whoosh', 'boom', 'rise', 'tick', 'pop'.
    """
    out_path.parent.mkdir(parents=True, exist_ok=True)
    sample_rate = 44100

    if sfx_type == "boom":
        # 0.45s 808 sub bass drop from 120Hz to 35Hz with exponential decay
        duration = 0.45
        total_samples = int(sample_rate * duration)
        samples = []
        for i in range(total_samples):
            t = i / sample_rate
            freq = 120.0 * math.exp(-3.5 * t)
            phase = 2.0 * math.pi * freq * t
            amp = math.exp(-6.0 * t)
            val = int(32767.0 * amp * math.sin(phase) * 0.9)
            samples.append(max(-32768, min(32767, val)))

    elif sfx_type == "whoosh":
        # 0.35s wind whoosh with noise & sinusoidal sweep
        duration = 0.35
        total_samples = int(sample_rate * duration)
        samples = []
        import random
        rnd = random.Random(42)
        for i in range(total_samples):
            t = i / sample_rate
            sweep = math.sin(math.pi * (i / total_samples))
            noise = (rnd.random() * 2.0 - 1.0)
            tone = math.sin(2.0 * math.pi * (300.0 + 900.0 * sweep) * t)
            val = int(32767.0 * (0.6 * noise + 0.4 * tone) * sweep * 0.8)
            samples.append(max(-32768, min(32767, val)))

    elif sfx_type == "rise":
        # 0.30s rising pitch swell from 220Hz to 700Hz
        duration = 0.30
        total_samples = int(sample_rate * duration)
        samples = []
        for i in range(total_samples):
            t = i / sample_rate
            freq = 220.0 + 480.0 * (t / duration)
            amp = (t / duration) * 0.8
            val = int(32767.0 * amp * math.sin(2.0 * math.pi * freq * t))
            samples.append(max(-32768, min(32767, val)))

    elif sfx_type == "pop":
        # 0.08s bubble pop
        duration = 0.08
        total_samples = int(sample_rate * duration)
        samples = []
        for i in range(total_samples):
            t = i / sample_rate
            freq = 550.0 - 350.0 * (t / duration)
            amp = math.exp(-30.0 * t)
            val = int(32767.0 * amp * math.sin(2.0 * math.pi * freq * t))
            samples.append(max(-32768, min(32767, val)))

    else:  # tick / click
        # 0.04s subtle mechanical click
        duration = 0.04
        total_samples = int(sample_rate * duration)
        samples = []
        for i in range(total_samples):
            t = i / sample_rate
            amp = math.exp(-90.0 * t)
            val = int(32767.0 * amp * math.sin(2.0 * math.pi * 1200.0 * t))
            samples.append(max(-32768, min(32767, val)))

    raw_bytes = struct.pack(f"<{len(samples)}h", *samples)
    with wave.open(str(out_path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(raw_bytes)

    return out_path
