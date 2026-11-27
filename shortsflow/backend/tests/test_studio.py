from pathlib import Path
import wave

from app.services.sfx import generate_sfx_wav
from app.services.silence import detect_silence_intervals


def test_generate_sfx_wav_all_types(tmp_path: Path):
    for s_type in ["whoosh", "boom", "rise", "tick", "pop"]:
        out = tmp_path / f"{s_type}.wav"
        generate_sfx_wav(s_type, out)
        assert out.exists()
        assert out.stat().st_size > 100
        with wave.open(str(out), "rb") as wf:
            assert wf.getnchannels() == 1
            assert wf.getframerate() == 44100
            assert wf.getsampwidth() == 2
