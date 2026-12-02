import atexit
import os
from pathlib import Path
import shutil
import tempfile

# Keep the suite hermetic. This runs before any app module is imported, so the app's engine and settings
# use a throwaway folder. These are set outright (not setdefault): .env or the shell may point at real data.
_root = Path(tempfile.mkdtemp(prefix="shortsflow-tests-"))
atexit.register(shutil.rmtree, _root, ignore_errors=True)
os.environ["DATABASE_URL"] = f"sqlite:///{(_root / 'test.db').as_posix()}"
os.environ["STORAGE_DIR"] = _root.as_posix()
os.environ["WATCH_DIR"] = (_root / "watch").as_posix()
os.environ["LOCAL_BACKGROUND_DISPATCH"] = "true"
os.environ["AUTH_ENABLED"] = "false"  # tests/test_auth.py turns the login on for its own app
os.environ["APP_PASSWORD"] = ""
# No ~67MB embedding-model download and no paid API calls.
os.environ["SEARCH_EMBEDDINGS"] = "hash"
for _key in ("ANTHROPIC_API_KEY", "GROQ_API_KEY", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"):
    os.environ[_key] = ""
