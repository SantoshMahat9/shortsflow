import pytest

from app.services.ingest import (
    assemble_upload_chunks,
    format_section_range,
    parse_yt_heatmap,
    save_upload_chunk,
    validate_video_filename,
)
from app.storage import LocalStorageAdapter


def test_validate_video_filename():
    assert validate_video_filename("podcast.mp4") == ".mp4"
    assert validate_video_filename("CLIP.MOV") == ".mov"
    assert validate_video_filename("stream.webm") == ".webm"
    with pytest.raises(ValueError):
        validate_video_filename("notes.txt")


def test_chunked_upload_assembly(tmp_path):
    storage = LocalStorageAdapter(tmp_path)
    save_upload_chunk(storage, "up-1", 0, b"hello-")
    save_upload_chunk(storage, "up-1", 1, b"clipforge")

    key = assemble_upload_chunks(storage, "up-1", "demo.mp4", total_chunks=2, project_id="proj-1")
    assert key == "projects/proj-1/source.mp4"
    assert storage.resolve_local_path(key).read_bytes() == b"hello-clipforge"


def test_parse_yt_heatmap_and_section_range():
    raw = [
        {"start_time": 12.0, "end_time": 18.0, "value": 0.92},
        {"start_time": 2.0, "end_time": 5.0, "value": 0.12},
    ]
    parsed = parse_yt_heatmap(raw)
    assert len(parsed) == 2
    assert parsed[0]["start_sec"] == 2.0
    assert parsed[1]["value"] == 0.92
    assert format_section_range(15.5, 48.25) == "*15.50-48.25"
