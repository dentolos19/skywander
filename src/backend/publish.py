"""Private R2 assets through the data bridge; the database is updated only after all uploads."""

import hashlib
import os
import re
import threading
import time
from contextlib import closing
from urllib.parse import quote
from uuid import UUID

import requests
from database import Bridge, DataError
from inspect_fits import MAX_FITS_BYTES
from region_budget import charge

CONTENT_TYPES = {
    ".fits": "application/fits",
    ".png": "image/png",
    ".json": "application/json",
    "": "text/plain",
}


class TileRegistry:
    """Thread-safe set of shared tile keys already verified in private storage."""

    def __init__(self):
        self._lock = threading.Lock()
        self._keys: set[str] = set()

    def has(self, key: str) -> bool:
        with self._lock:
            return key in self._keys

    def add(self, key: str) -> None:
        with self._lock:
            self._keys.add(key)


class StorageError(DataError):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


class Storage:
    """The private bucket, reached through the Worker's data bridge (`/objects/<key>`)."""

    def __init__(self, bridge: Bridge):
        self.bridge = bridge

    def _request(self, method: str, key: str, **kwargs):
        response = self.bridge.request(
            method, f"objects/{quote(key, safe='/')}", **kwargs
        )
        if response.status_code == 404 and method in ("GET", "HEAD"):
            return None
        if not response.ok:
            response.close()
            raise StorageError(
                response.status_code,
                f"Storage answered HTTP {response.status_code} for {method}",
            )
        return response

    def put(self, key: str, body, content_type: str) -> None:
        self._request("PUT", key, data=body, headers={"Content-Type": content_type})

    def head(self, key: str) -> dict | None:
        response = self._request("HEAD", key)
        if response is None:
            return None
        return {
            "ContentLength": int(response.headers["Content-Length"]),
            "ETag": response.headers.get("ETag"),
        }

    def get(self, key: str):
        """The streaming response for `key`, or None when it does not exist."""
        return self._request("GET", key, stream=True)


def storage_client():
    return Storage(Bridge(os.environ["SKYWANDER_DATA_URL"]))


def retry_storage(operation):
    for attempt in range(3):
        try:
            return operation()
        except DataError as error:
            status = error.status if isinstance(error, StorageError) else None
            if attempt == 2 or (status is not None and status < 500 and status != 429):
                raise
            time.sleep(2**attempt)


def upload_file(client, path, key):
    def upload():
        charge("output_bytes", path.stat().st_size)
        with open(path, "rb") as file:
            client.put(key, file, CONTENT_TYPES[path.suffix])

    retry_storage(upload)


def asset_prefix(atlas, version):
    if not re.fullmatch(r"[a-f0-9]{24}", version):
        raise ValueError("Invalid storage version")
    region = UUID(str(atlas.get("region_id")))
    return f"regions/{region}/{version}"


def upload_tile(client, path, prefix, uploaded=None):
    """Immutable shared tiles can be reused across daily snapshot manifests."""
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    key = f"{prefix}/tiles/{digest}.png"
    if uploaded is not None and uploaded.has(key):
        return key
    response = retry_storage(lambda: client.head(key))
    if response is None:
        upload_file(client, path, key)
    elif response["ContentLength"] != path.stat().st_size:
        raise ValueError("Shared tile size mismatch")
    if uploaded is not None:
        uploaded.add(key)
    return key


def download_reference(client, key, path):
    def download():
        response = client.get(key)
        if response is None:
            raise FileNotFoundError(f"Stored reference {key} does not exist")
        with closing(response), path.open("wb") as file:
            total = 0
            try:
                for chunk in response.iter_content(1 << 20):
                    total += len(chunk)
                    charge("input_bytes", len(chunk))
                    if total > MAX_FITS_BYTES:
                        raise ValueError("Stored reference exceeds the FITS size limit")
                    file.write(chunk)
            except requests.RequestException as error:
                raise DataError(
                    f"The stored reference download failed ({type(error).__name__})"
                ) from error

    retry_storage(download)
