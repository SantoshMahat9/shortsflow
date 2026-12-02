"""The backend serves the built UI on its own port, without hiding the API or exposing other files."""
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.main import mount_frontend


def _app(tmp_path: Path) -> TestClient:
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<title>ShortsFlow</title>", encoding="utf-8")
    (dist / "assets" / "app.js").write_text("1", encoding="utf-8")
    (tmp_path / ".env").write_text("SECRET=1", encoding="utf-8")
    api = FastAPI()
    api.get("/api/ping")(lambda: {"ok": True})
    assert mount_frontend(api, dist)
    return TestClient(api)


def test_ui_and_api_share_one_port(tmp_path):
    client = _app(tmp_path)
    home = client.get("/")
    assert "ShortsFlow" in home.text and home.headers["cache-control"] == "no-cache"
    assert client.get("/assets/app.js").text == "1"
    assert client.get("/api/ping").json() == {"ok": True}
    assert client.get("/api/missing").status_code == 404


def test_files_outside_the_build_are_not_served(tmp_path):
    client = _app(tmp_path)
    for path in ("/.env", "/../.env", "/%2e%2e/.env", "/..%2f.env", "/assets/..%5c..%5c.env"):
        res = client.get(path)
        assert res.status_code == 404 and "SECRET" not in res.text


def test_nothing_is_mounted_before_the_ui_is_built(tmp_path):
    assert mount_frontend(FastAPI(), tmp_path) is False
