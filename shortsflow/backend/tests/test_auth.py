"""Login: nothing works before a password exists, and nothing works without logging in."""
import time

from fastapi.testclient import TestClient
import pytest

from app.config import get_settings
from app.database import SessionLocal, init_db
from app.main import app
from app.models import AppAuth
from app.services import auth

PASSWORD = "correct horse battery"


def _client(local: bool = True, **headers) -> TestClient:
    """local=True: a browser on the PC (loopback address, localhost Host). Otherwise a remote device."""
    if local:
        return TestClient(app, base_url="http://localhost:8010", client=("127.0.0.1", 50000), headers=headers)
    return TestClient(app, base_url="http://my-pc.tail.ts.net", client=("100.101.102.103", 50000), headers=headers)


@pytest.fixture(autouse=True)
def login_on(monkeypatch):
    """Turn the login on with no password yet, and put everything back afterwards."""
    monkeypatch.setenv("AUTH_ENABLED", "true")
    monkeypatch.setenv("APP_PASSWORD", "")
    get_settings.cache_clear()
    init_db()
    with SessionLocal() as db:
        row = db.get(AppAuth, 1)
        if row is not None:
            row.password_hash = None
            db.commit()
        auth.load_state(db, get_settings())
    auth.STATE.failures.clear()
    yield
    monkeypatch.setenv("AUTH_ENABLED", "false")
    get_settings.cache_clear()
    with SessionLocal() as db:
        auth.load_state(db, get_settings())


def _setup(client: TestClient) -> None:
    res = client.post("/api/auth/setup", json={"password": PASSWORD})
    assert res.status_code == 200, res.text


def test_everything_is_locked_until_a_password_exists():
    remote = _client(local=False)
    assert remote.get("/api/jobs").status_code == 401
    assert remote.get("/api/media/clips/x/y.mp4").status_code == 401
    assert remote.get("/docs").status_code == 401 and remote.get("/openapi.json").status_code == 401
    assert remote.get("/health").status_code == 200
    assert remote.get("/api/auth/status").json() == {
        "authenticated": False, "password_set": False, "can_setup": False, "password_from_env": False}
    assert _client().get("/api/auth/status").json()["can_setup"] is True


def test_only_a_browser_on_the_pc_can_create_the_password():
    assert _client(local=False).post("/api/auth/setup", json={"password": PASSWORD}).status_code == 403
    # Tailscale serve / Render connect from 127.0.0.1 too, but they add proxy headers.
    proxied = _client(**{"X-Forwarded-For": "100.64.0.9", "Tailscale-User-Login": "someone@example.com"})
    assert proxied.post("/api/auth/setup", json={"password": PASSWORD}).status_code == 403
    assert _client().post("/api/auth/setup", json={"password": "short"}).status_code == 400
    local = _client()
    _setup(local)
    assert local.get("/api/jobs").status_code == 200  # setting up also logs this browser in
    assert _client().post("/api/auth/setup", json={"password": "another password"}).status_code == 409
    with SessionLocal() as db:
        stored = db.get(AppAuth, 1).password_hash
    assert stored.startswith("scrypt$") and PASSWORD not in stored


def test_remote_devices_log_in_with_the_password():
    _setup(_client())
    phone = _client(local=False)
    assert phone.get("/api/jobs").status_code == 401
    assert phone.post("/api/auth/login", json={"password": "wrong password"}).status_code == 401
    res = phone.post("/api/auth/login", json={"password": PASSWORD})
    assert res.status_code == 200
    cookie = res.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=lax" in cookie
    assert phone.get("/api/jobs").status_code == 200
    assert phone.get("/api/auth/status").json()["authenticated"] is True
    phone.post("/api/auth/logout")
    assert phone.get("/api/jobs").status_code == 401


def test_https_logins_get_a_secure_cookie():
    _setup(_client())
    res = _client(local=False, **{"X-Forwarded-Proto": "https"}).post("/api/auth/login", json={"password": PASSWORD})
    assert "secure" in res.headers["set-cookie"].lower()


def test_guessing_is_locked_out_per_device():
    _setup(_client())
    attacker = _client(local=False)
    for _ in range(auth.MAX_FAILURES):
        assert attacker.post("/api/auth/login", json={"password": "guess guess"}).status_code == 401
    locked = attacker.post("/api/auth/login", json={"password": PASSWORD})
    assert locked.status_code == 429 and "Try again" in locked.json()["detail"]
    assert _client().post("/api/auth/login", json={"password": PASSWORD}).status_code == 200  # other device


def test_changing_the_password_signs_out_every_other_device():
    local = _client()
    _setup(local)
    phone = _client(local=False)
    phone.post("/api/auth/login", json={"password": PASSWORD})
    assert local.post("/api/auth/password", json={"current_password": "nope nope", "new_password": "x" * 10}).status_code == 401
    assert local.post("/api/auth/password", json={"current_password": PASSWORD, "new_password": "short"}).status_code == 400
    res = local.post("/api/auth/password", json={"current_password": PASSWORD, "new_password": "a brand new password"})
    assert res.status_code == 200
    assert local.get("/api/jobs").status_code == 200  # this browser got a fresh session
    assert phone.get("/api/jobs").status_code == 401
    assert phone.post("/api/auth/login", json={"password": PASSWORD}).status_code == 401
    assert phone.post("/api/auth/login", json={"password": "a brand new password"}).status_code == 200


def test_forged_and_expired_sessions_are_refused():
    _setup(_client())
    token = auth.STATE.issue()
    payload, sig = token.rsplit(".", 1)
    assert auth.STATE.valid(token)
    assert not auth.STATE.valid(f"{payload}.{sig[:-2]}AA")
    assert not auth.STATE.valid(payload[:-3] + "abc." + sig)
    assert not auth.STATE.valid(auth.STATE.issue(now=time.time() - auth.SESSION_SECONDS - 5))
    client = _client(local=False)
    client.cookies.set(auth.COOKIE_NAME, f"{payload}.{sig[:-2]}AA")
    assert client.get("/api/jobs").status_code == 401


def test_other_websites_cannot_send_requests_with_the_login():
    local = _client()
    _setup(local)
    evil = local.post("/api/autopilot/scan", headers={"Origin": "http://evil.example"})
    assert evil.status_code == 403
    assert local.post("/api/autopilot/scan", headers={"Origin": "http://localhost:8010"}).status_code == 200
    assert local.post("/api/autopilot/scan", headers={"Origin": "http://localhost:3010"}).status_code == 200  # dev UI
    # Login and setup are protected too: a page elsewhere cannot log the browser in to its own account.
    assert local.post("/api/auth/login", json={"password": PASSWORD}, headers={"Origin": "http://evil.example"}).status_code == 403


def test_password_from_env_for_servers(monkeypatch):
    monkeypatch.setenv("APP_PASSWORD", "server password 123")
    get_settings.cache_clear()
    with SessionLocal() as db:
        auth.load_state(db, get_settings())
    remote = _client(local=False)
    assert remote.get("/api/auth/status").json()["password_from_env"] is True
    assert _client().post("/api/auth/setup", json={"password": PASSWORD}).status_code == 409
    assert remote.post("/api/auth/login", json={"password": "server password 123"}).status_code == 200
    res = remote.post("/api/auth/password", json={"current_password": "server password 123", "new_password": "x" * 12})
    assert res.status_code == 400 and ".env" in res.json()["detail"]


def test_the_website_itself_loads_without_a_login(tmp_path):
    from fastapi import FastAPI

    from app.main import mount_frontend

    site = FastAPI()
    site.add_middleware(auth.AuthMiddleware, get_settings=get_settings, session_factory=SessionLocal)
    site.get("/api/jobs")(lambda: [])
    (tmp_path / "index.html").write_text("<title>ShortsFlow</title>", encoding="utf-8")
    mount_frontend(site, tmp_path)
    client = TestClient(site, client=("100.1.2.3", 1))
    assert "ShortsFlow" in client.get("/").text
    assert client.get("/api/jobs").status_code == 401


def test_reset_command_removes_the_password(capsys):
    _setup(_client())
    from app.reset_password import main as reset

    reset()
    assert "Password removed" in capsys.readouterr().out
    with SessionLocal() as db:
        assert db.get(AppAuth, 1).password_hash is None
        auth.load_state(db, get_settings())
    assert _client(local=False).get("/api/auth/status").json()["password_set"] is False


def test_lockout_cannot_be_dodged_by_inventing_addresses():
    """Behind Render/Tailscale only the last X-Forwarded-For entry is real; earlier ones are client-made."""
    _setup(_client())
    for i in range(auth.MAX_FAILURES):
        spoofer = _client(local=False, **{"X-Forwarded-For": f"10.0.0.{i}, 203.0.113.7"})
        assert spoofer.post("/api/auth/login", json={"password": "guess guess"}).status_code == 401
    again = _client(local=False, **{"X-Forwarded-For": "10.9.9.9, 203.0.113.7"})
    assert again.post("/api/auth/login", json={"password": PASSWORD}).status_code == 429
    other = _client(local=False, **{"X-Forwarded-For": "198.51.100.4"})
    assert other.post("/api/auth/login", json={"password": PASSWORD}).status_code == 200
