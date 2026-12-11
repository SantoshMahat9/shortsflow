"""Symmetric authenticated encryption (Fernet) for stored OAuth credentials and tokens."""
import base64
import hashlib

from cryptography.fernet import Fernet, InvalidToken

_PREFIX = "enc:v1:"


def _fernet(secret_material: str) -> Fernet:
    material = (secret_material or "shortsflow-local-fallback-secret").encode("utf-8")
    digest = hashlib.sha256(material).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def encrypt_secret(plaintext: str, secret_material: str) -> str:
    """Encrypt plaintext credentials at rest with Fernet AES-128-CBC + HMAC-SHA256."""
    if not plaintext:
        return ""
    if plaintext.startswith(_PREFIX):
        return plaintext
    token = _fernet(secret_material).encrypt(plaintext.encode("utf-8")).decode("ascii")
    return f"{_PREFIX}{token}"


def decrypt_secret(ciphertext: str, secret_material: str) -> str:
    """Decrypt Fernet-protected secrets, passing through legacy unencrypted JSON cleanly."""
    if not ciphertext:
        return ""
    if not ciphertext.startswith(_PREFIX):
        return ciphertext
    payload = ciphertext[len(_PREFIX):].encode("ascii")
    try:
        return _fernet(secret_material).decrypt(payload).decode("utf-8")
    except InvalidToken as exc:
        raise ValueError("Stored YouTube credentials could not be decrypted with current server secret.") from exc
