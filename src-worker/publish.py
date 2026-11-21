"""Private S3 assets; the database is updated only after all uploads."""

import hashlib
import os
import re
import threading
import time
from contextlib import closing
from urllib.parse import urlparse
from uuid import UUID

import boto3
from botocore.config import Config
from botocore.exceptions import (
    ClientError,
    ConnectionClosedError,
    ConnectTimeoutError,
    EndpointConnectionError,
    IncompleteReadError,
    ReadTimeoutError,
    ResponseStreamingError,
)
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


def storage_client():
    endpoint = os.environ["AWS_ENDPOINT_URL_S3"]
    key = os.environ["AWS_ACCESS_KEY_ID"]
    secret = os.environ["AWS_SECRET_ACCESS_KEY"]
    parsed = urlparse(endpoint)
    local_mock = parsed.scheme == "http" and (
        parsed.hostname in ("127.0.0.1", "localhost")
        or (parsed.hostname == "host.docker.internal" and parsed.port == 9090)
    )
    if not local_mock and (key == "tekong" or secret == "tekong"):
        raise ValueError("Production storage requires real AWS credentials")
    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=key,
        aws_secret_access_key=secret,
        region_name=os.environ.get("AWS_REGION", "us-east-1"),
        config=Config(
            s3={"addressing_style": "path"},
            signature_version="s3v4",
            connect_timeout=15,
            read_timeout=120,
            max_pool_connections=16,
            retries={"total_max_attempts": 1, "mode": "standard"},
        ),
    )


def retry_storage(operation):
    for attempt in range(3):
        try:
            return operation()
        except (
            ClientError,
            ConnectionClosedError,
            EndpointConnectionError,
            ReadTimeoutError,
            ResponseStreamingError,
            IncompleteReadError,
            ConnectTimeoutError,
        ) as error:
            status = (
                error.response["ResponseMetadata"]["HTTPStatusCode"]
                if isinstance(error, ClientError)
                else None
            )
            if attempt == 2 or (status is not None and status < 500 and status != 429):
                raise
            time.sleep(2**attempt)


def upload_file(client, path, key):
    def upload():
        charge("output_bytes", path.stat().st_size)
        with open(path, "rb") as file:
            client.put_object(
                Bucket="main",
                Key=key,
                Body=file,
                ContentType=CONTENT_TYPES[path.suffix],
            )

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
    try:
        response = retry_storage(lambda: client.head_object(Bucket="main", Key=key))
        if response["ContentLength"] != path.stat().st_size:
            raise ValueError("Shared tile size mismatch")
    except ClientError as error:
        if error.response["ResponseMetadata"]["HTTPStatusCode"] != 404:
            raise
        upload_file(client, path, key)
    if uploaded is not None:
        uploaded.add(key)
    return key


def download_reference(client, key, path):
    def download():
        response = client.get_object(Bucket="main", Key=key)
        with closing(response["Body"]) as body, path.open("wb") as file:
            total = 0
            for chunk in body.iter_chunks(1 << 20):
                total += len(chunk)
                charge("input_bytes", len(chunk))
                if total > MAX_FITS_BYTES:
                    raise ValueError("Stored reference exceeds the FITS size limit")
                file.write(chunk)

    retry_storage(download)
