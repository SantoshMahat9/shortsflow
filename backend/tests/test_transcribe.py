from app.services.transcribe import assign_speakers_to_words, build_transcript_chunks


def test_assign_speakers_and_build_chunks():
    words = [
        {"word": "Welcome", "start": 0.0, "end": 0.5},
        {"word": "back.", "start": 0.55, "end": 1.0},
        {"word": "Thanks", "start": 2.0, "end": 2.4},
        {"word": "for", "start": 2.45, "end": 2.7},
        {"word": "having", "start": 2.75, "end": 3.1},
        {"word": "me.", "start": 3.15, "end": 3.6},
    ]
    segments = [
        {"start": 0.0, "end": 1.2, "speaker": "SPEAKER_00"},
        {"start": 1.9, "end": 3.8, "speaker": "SPEAKER_01"},
    ]
    diarized = assign_speakers_to_words(words, segments)
    assert diarized[0]["speaker"] == "SPEAKER_00"
    assert diarized[2]["speaker"] == "SPEAKER_01"

    chunks = build_transcript_chunks(diarized, max_chunk_sec=20.0, pause_split_sec=0.8)
    assert len(chunks) == 2
    assert chunks[0]["speaker"] == "SPEAKER_00"
    assert chunks[0]["text"] == "Welcome back."
    assert chunks[1]["speaker"] == "SPEAKER_01"
    assert chunks[1]["text"] == "Thanks for having me."
