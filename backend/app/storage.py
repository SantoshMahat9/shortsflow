from abc import ABC, abstractmethod
from pathlib import Path
import shutil

import boto3

from app.config import Settings, get_settings


class StorageAdapter(ABC):
    """Abstract file storage adapter supporting local /storage and S3/R2."""

    @abstractmethod
    def resolve_local_path(self, relative_key: str) -> Path:
        """Return an absolute local filesystem path for reading/writing media."""

    @abstractmethod
    def save_local_file(self, src_path: Path, relative_key: str) -> str:
        """Persist a local file under relative_key and return the canonical key."""

    @abstractmethod
    def exists(self, relative_key: str) -> bool:
        """Check whether relative_key exists in storage."""

    @abstractmethod
    def delete(self, relative_key: str) -> None:
        """Remove a stored object if present."""


class LocalStorageAdapter(StorageAdapter):
    def __init__(self, root: Path):
        self.root = root
        self.root.mkdir(parents=True, exist_ok=True)

    def resolve_local_path(self, relative_key: str) -> Path:
        clean = relative_key.lstrip("/").replace("\\", "/")
        target = (self.root / clean).resolve()
        if not str(target).startswith(str(self.root.resolve())):
            raise ValueError(f"Unsafe storage key: {relative_key}")
        target.parent.mkdir(parents=True, exist_ok=True)
        return target

    def save_local_file(self, src_path: Path, relative_key: str) -> str:
        dest = self.resolve_local_path(relative_key)
        if src_path.resolve() != dest.resolve():
            shutil.copy2(src_path, dest)
        return relative_key.lstrip("/").replace("\\", "/")

    def exists(self, relative_key: str) -> bool:
        return self.resolve_local_path(relative_key).exists()

    def delete(self, relative_key: str) -> None:
        path = self.resolve_local_path(relative_key)
        if path.exists():
            path.unlink()


class S3StorageAdapter(StorageAdapter):
    """S3 / Cloudflare R2 storage adapter backed by a local scratch cache for FFmpeg."""

    def __init__(self, settings: Settings):
        self.local_cache = LocalStorageAdapter(settings.storage_root)
        self.bucket = settings.S3_BUCKET_NAME
        self.client = boto3.client(
            "s3",
            endpoint_url=settings.S3_ENDPOINT_URL or None,
            aws_access_key_id=settings.S3_ACCESS_KEY_ID,
            aws_secret_access_key=settings.S3_SECRET_ACCESS_KEY,
            region_name=settings.S3_REGION or "auto",
        )

    def resolve_local_path(self, relative_key: str) -> Path:
        local_path = self.local_cache.resolve_local_path(relative_key)
        if not local_path.exists():
            try:
                self.client.download_file(self.bucket, relative_key.lstrip("/"), str(local_path))
            except Exception:
                pass
        return local_path

    def save_local_file(self, src_path: Path, relative_key: str) -> str:
        clean = self.local_cache.save_local_file(src_path, relative_key)
        self.client.upload_file(str(src_path), self.bucket, clean)
        return clean

    def exists(self, relative_key: str) -> bool:
        if self.local_cache.exists(relative_key):
            return True
        try:
            self.client.head_object(Bucket=self.bucket, Key=relative_key.lstrip("/"))
            return True
        except Exception:
            return False

    def delete(self, relative_key: str) -> None:
        self.local_cache.delete(relative_key)
        try:
            self.client.delete_object(Bucket=self.bucket, Key=relative_key.lstrip("/"))
        except Exception:
            pass


def get_storage(settings: Settings | None = None) -> StorageAdapter:
    cfg = settings or get_settings()
    if cfg.STORAGE_BACKEND == "s3" and cfg.S3_ACCESS_KEY_ID:
        return S3StorageAdapter(cfg)
    return LocalStorageAdapter(cfg.storage_root)
