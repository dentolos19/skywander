"""
publish.py — upload pipeline outputs to S3-compatible storage (local S3Mock or Cloudflare R2).

Environment variables (defaults match Dennise's local docker-compose setup):
  AWS_ENDPOINT_URL_S3          http://127.0.0.1:9090   — S3 API endpoint (boto3 only)
  AWS_PUBLIC_BASE_URL   http://127.0.0.1:9090/main  — public CDN base URL written into manifest
  AWS_BUCKET            main
  AWS_ACCESS_KEY_ID    tekong
  AWS_SECRET_ACCESS_KEY tekong
  AWS_REGION           us-east-1

For Cloudflare R2 in prod, AWS_ENDPOINT_URL_S3 and AWS_PUBLIC_BASE_URL are DIFFERENT:
  AWS_ENDPOINT_URL_S3        = https://<account-id>.r2.cloudflarestorage.com  (API, not public)
  AWS_PUBLIC_BASE_URL = https://pub-xxxx.r2.dev  (public CDN, written into preview_url)

Key layout in bucket:
  spherex/<frame-id>/preview.png   — per-frame preview image
  spherex/catalog/manifest.json    — public catalog pointer
"""
from __future__ import annotations

import functools
import os
from pathlib import Path

import boto3
from botocore.config import Config

import logging
import sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from logger import get_logger

logger = get_logger("publish")

# Botocore emits full HTTP headers (including Authorization with access key ID) at DEBUG.
# Suppress to WARNING so dev log files never capture credentials.
logging.getLogger("botocore").setLevel(logging.WARNING)
logging.getLogger("boto3").setLevel(logging.WARNING)
logging.getLogger("s3transfer").setLevel(logging.WARNING)

_CONTENT_TYPES = {
    ".png": "image/png",
    ".json": "application/json",
}

_LOCAL_ENDPOINTS = {"http://127.", "http://localhost", "http://0.0.0.0"}


def _is_local_endpoint(endpoint: str) -> bool:
    return any(endpoint.startswith(p) for p in _LOCAL_ENDPOINTS)


def _client():
    endpoint = os.environ.get("AWS_ENDPOINT_URL_S3", "http://127.0.0.1:9090")
    key_id = os.environ.get("AWS_ACCESS_KEY_ID", "tekong")
    secret = os.environ.get("AWS_SECRET_ACCESS_KEY", "tekong")

    # Guard against accidentally using local dev credentials against a real endpoint
    if not _is_local_endpoint(endpoint):
        if key_id == "tekong" or secret == "tekong":
            raise EnvironmentError(
                f"AWS_ENDPOINT_URL_S3 is set to a non-local endpoint ({endpoint}) but "
                "AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY still use the local dev defaults. "
                "Set real R2 credentials in your environment before publishing to prod."
            )

    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=key_id,
        aws_secret_access_key=secret,
        region_name=os.environ.get("AWS_REGION", "us-east-1"),
        config=Config(signature_version="s3v4"),
    )


def preview_key(frame_id: str) -> str:
    """Return the S3 key for a frame's preview image."""
    return f"spherex/{frame_id}/preview.png"


def public_url(key: str) -> str:
    """
    Return the public-facing URL for a bucket key.

    Uses AWS_PUBLIC_BASE_URL (the CDN/public domain), NOT AWS_ENDPOINT_URL_S3
    (the S3 API endpoint which may require authentication).
    For local dev both are the same. For prod R2 they differ.
    """
    base = os.environ.get(
        "AWS_PUBLIC_BASE_URL",
        f"{os.environ.get('AWS_ENDPOINT_URL_S3', 'http://127.0.0.1:9090')}/{os.environ.get('AWS_BUCKET', 'main')}",
    )
    return f"{base.rstrip('/')}/{key}"


def upload_file(local_path: str | Path, key: str) -> str:
    """Upload a file to S3 and return its public URL."""
    local_path = Path(local_path)
    bucket = os.environ.get("AWS_BUCKET", "main")
    content_type = _CONTENT_TYPES.get(local_path.suffix, "application/octet-stream")

    s3 = _client()
    with open(local_path, "rb") as f:
        s3.put_object(
            Bucket=bucket,
            Key=key,
            Body=f,
            ContentType=content_type,
        )
    url = public_url(key)
    logger.info(f"  Uploaded {local_path.name} → {url}")
    return url


def publish_run(
    preview_paths: dict[str, Path],
    manifest_path: str | Path,
    frame_ids: dict[str, str],
) -> None:
    """
    Upload preview PNGs then manifest.json to S3.

    manifest_path must already exist on disk (written by manifest.save() before this call).
    PNGs are uploaded first; manifest is uploaded last as the atomic catalog pointer update.
    If any upload fails, the exception propagates — the caller decides how to handle it.
    """
    logger.info("Publishing to S3 ...")

    failed_previews: list[str] = []
    for label, frame_id in frame_ids.items():
        path = preview_paths[label]
        key = preview_key(frame_id)
        try:
            upload_file(path, key)
        except Exception as e:
            logger.warning(f"  Preview upload failed for {label} ({key}): {e}")
            failed_previews.append(label)

    if failed_previews:
        raise RuntimeError(f"Preview uploads failed: {', '.join(failed_previews)}; catalog not updated")

    manifest_key = "spherex/catalog/manifest.json"
    manifest_url = upload_file(manifest_path, manifest_key)
    logger.info(f"Publish complete. Catalog at: {manifest_url}")
