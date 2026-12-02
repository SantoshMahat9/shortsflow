"""
Single-owner login for ShortsFlow.

- The password is either APP_PASSWORD from .env (for servers) or created once in the app, stored as a scrypt
  hash. Until one exists, every API request is refused, and only a browser on the PC itself may create it.
- A login gives a signed, HttpOnly session cookie. Changing the password signs every old session out.
- AuthMiddleware guards /api/*, /docs and /openapi.json. The website files themselves are public (they only
  show the login screen); /health and /api/auth/* are open so the screen can work.
"""
import base64
from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import hmac
import json
import os
import secrets
import threading
import time

from app.config import Settings

COOKIE_NAME = "sf_session"
SESSION_SECONDS = 30 * 24 * 3600
MIN_PASSWORD_LENGTH = 8
MAX_FAILURES = 5
FAILURE_WINDOW = 10 * 60
LOCAL_HOSTS = {"127.0.0.1", "::1", "localhost"}
# Set by proxies (Tailscale serve, Render, nginx...): such a request did not come from a browser on this PC.
PROXY_HEADERS = (b"x-forwarded-for", b"forwarded", b"x-real-ip", b"tailscale-user-login", b"x-forwarded-host")
UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


# ------------------------------------------------------------------ passwords
def hash_password(password: str) -> str:
    salt = os.urandom(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, salt_hex, digest_hex = stored.split("$")
    except ValueError:
        return False
    if scheme != "scrypt":
        return False
    digest = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt_hex), n=2**14, r=8, p=1, dklen=32)
    return hmac.compare_digest(digest.hex(), digest_hex)


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


# ------------------------------------------------------------------ state
@dataclass
class AuthState:
    """What the middleware needs, kept in memory so requests do not hit the database."""
    password_hash: str | None = None
    env_password: str = ""
    secret: bytes = b""
    loaded: bool = False
    failures: dict[str, list[float]] = field(default_factory=dict)
    lock: threading.Lock = field(default_factory=threading.Lock)

    @property
    def password_set(self) -> bool:
        return bool(self.env_password or self.password_hash)

    def fingerprint(self) -> str:
        """Changes whenever the password changes, which invalidates every session issued before."""
        basis = self.env_password or self.password_hash or ""
        return hashlib.sha256(basis.encode()).hexdigest()[:16]

    def check_password(self, password: str) -> bool:
        if self.env_password:
            return hmac.compare_digest(
                hashlib.sha256(password.encode()).digest(), hashlib.sha256(self.env_password.encode()).digest()
            )
        return bool(self.password_hash) and verify_password(password, self.password_hash or "")

    # sessions
    def issue(self, now: float | None = None) -> str:
        payload = _b64(json.dumps({"v": self.fingerprint(), "exp": int((now or time.time()) + SESSION_SECONDS)}).encode())
        sig = _b64(hmac.new(self.secret, payload.encode(), hashlib.sha256).digest())
        return f"{payload}.{sig}"

    def valid(self, token: str | None, now: float | None = None) -> bool:
        if not token or not self.password_set or "." not in token:
            return False
        payload, sig = token.rsplit(".", 1)
        expected = _b64(hmac.new(self.secret, payload.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(sig, expected):
            return False
        try:
            data = json.loads(_unb64(payload))
        except (ValueError, json.JSONDecodeError):
            return False
        return data.get("v") == self.fingerprint() and int(data.get("exp", 0)) > (now or time.time())

    # brute-force protection
    def locked_for(self, key: str, now: float | None = None) -> int:
        """Seconds until this client may try again (0 = allowed)."""
        now = now or time.time()
        with self.lock:
            recent = [t for t in self.failures.get(key, []) if now - t < FAILURE_WINDOW]
            self.failures[key] = recent
            if len(recent) < MAX_FAILURES:
                return 0
            return int(FAILURE_WINDOW - (now - recent[0])) + 1

    def record_failure(self, key: str) -> None:
        with self.lock:
            self.failures.setdefault(key, []).append(time.time())

    def clear_failures(self, key: str) -> None:
        with self.lock:
            self.failures.pop(key, None)


STATE = AuthState()


def load_state(db, settings: Settings) -> AuthState:
    """Read the password and session secret (creating the secret once) into STATE."""
    from app.models import AppAuth

    row = db.get(AppAuth, 1)
    if row is None:
        row = AppAuth(id=1, session_secret=secrets.token_hex(32))
        db.add(row)
        db.commit()
    STATE.env_password = settings.APP_PASSWORD
    STATE.password_hash = row.password_hash
    STATE.secret = (settings.SESSION_SECRET or row.session_secret).encode()
    STATE.loaded = True
    return STATE


def save_password(db, password: str) -> None:
    from app.models import AppAuth

    row = db.get(AppAuth, 1)
    row.password_hash = hash_password(password)
    row.updated_at = datetime.now(timezone.utc)
    db.commit()
    STATE.password_hash = row.password_hash


# ------------------------------------------------------------------ request helpers
def _headers(scope) -> dict[bytes, bytes]:
    return {k.lower(): v for k, v in scope.get("headers", [])}


def is_direct_local(scope) -> bool:
    """A browser on this PC talking to the server directly: no proxy, loopback address, localhost Host."""
    headers = _headers(scope)
    if any(h in headers for h in PROXY_HEADERS):
        return False
    client = (scope.get("client") or ("", 0))[0]
    host = headers.get(b"host", b"").decode("latin-1").rsplit(":", 1)[0].strip("[]").lower()
    return client in LOCAL_HOSTS and host in LOCAL_HOSTS


def client_key(scope) -> str:
    """
    Who is trying passwords, for the lockout. Behind a proxy, the last X-Forwarded-For entry is the address
    the proxy itself saw; earlier entries are whatever the client sent, so using them would let anyone dodge
    the lockout by inventing a new address for every guess.
    """
    headers = _headers(scope)
    forwarded = [p.strip() for p in headers.get(b"x-forwarded-for", b"").decode("latin-1").split(",") if p.strip()]
    return forwarded[-1] if forwarded else (scope.get("client") or ("unknown", 0))[0]


def is_https(scope) -> bool:
    proto = _headers(scope).get(b"x-forwarded-proto", b"").decode("latin-1")
    return scope.get("scheme") == "https" or proto == "https"


def same_origin_or_allowed(scope, allowed: list[str]) -> bool:
    """Blocks requests sent by other websites (CSRF). Requests without an Origin header are not from a page."""
    headers = _headers(scope)
    origin = headers.get(b"origin", b"").decode("latin-1")
    if not origin:
        return True
    host = headers.get(b"x-forwarded-host") or headers.get(b"host", b"")
    scheme = "https" if is_https(scope) else "http"
    return origin in {f"{scheme}://{host.decode('latin-1')}", *allowed}


def session_cookie(scope) -> str | None:
    raw = _headers(scope).get(b"cookie", b"").decode("latin-1")
    for part in raw.split(";"):
        name, _, value = part.strip().partition("=")
        if name == COOKIE_NAME:
            return value
    return None


def needs_login(path: str) -> bool:
    if path.startswith("/api/auth/") or path == "/health":
        return False
    return path.startswith("/api/") or path in ("/docs", "/redoc", "/openapi.json") or path.startswith("/docs/")


class AuthMiddleware:
    """Pure ASGI (keeps the live progress stream streaming). Add before CORSMiddleware so CORS wraps it."""

    def __init__(self, app, get_settings, session_factory):
        self.app = app
        self.get_settings = get_settings
        self.session_factory = session_factory

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        settings = self.get_settings()
        path = scope.get("path", "")
        if not settings.AUTH_ENABLED or not (path.startswith("/api/") or needs_login(path)):
            return await self.app(scope, receive, send)
        if scope.get("method") in UNSAFE_METHODS and not same_origin_or_allowed(scope, settings.cors_origin_list):
            return await _json(send, 403, "This request came from another website and was blocked.")
        if not needs_login(path):
            return await self.app(scope, receive, send)
        if not STATE.loaded:
            with self.session_factory() as db:
                load_state(db, settings)
        if STATE.valid(session_cookie(scope)):
            return await self.app(scope, receive, send)
        return await _json(send, 401, "Log in to use ShortsFlow.")


async def _json(send, status: int, detail: str) -> None:
    body = json.dumps({"detail": detail}).encode()
    await send({"type": "http.response.start", "status": status,
                "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]})
    await send({"type": "http.response.body", "body": body})
