"""The suite must never touch the real database or storage folder."""
from pathlib import Path
import tempfile

from app.config import get_settings
from app.database import engine


def test_suite_uses_a_throwaway_database_and_storage():
    tmp = Path(tempfile.gettempdir()).resolve()
    assert get_settings().storage_root.resolve().is_relative_to(tmp)
    assert Path(engine.url.database).resolve().is_relative_to(tmp)
