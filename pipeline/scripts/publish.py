"""
publish.py — upload pipeline outputs to S3-compatible storage (local S3Mock or Cloudflare R2).

Environment variables (defaults match Dennise's local docker-compose setup):
  S3_ENDPOINT   http://127.0.0.1:9090
  S3_BUCKET     main
  AWS_ACCESS_KEY_ID      tekong
  AWS_SECRET_ACCESS_KEY  tekong
  AWS_REGION             us-east-1

Key layout in bucket:
  spherex/<frame-id>/preview.png   — per-frame preview image
  spherex/catalog/manifest.json    — public catalog pointer
"""
from __future__ import annotations

import json
import os
from pathlib import Path

import boto3
from botocore.config import Config

import sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from logger import get_logger

logger = get_logger("publish")

_CONTENT_TYPES = {
    ".png": "image/png",
    ".json": "application/json",
}


def _client():
    return boto3.client(
        "s3",
        endpoint_url=os.environ.get("S3_ENDPOINT", "http://127.0.0.1:9090"),
        aws_access_key_id=os.environ.get("AWS_ACCESS_KEY_ID", "tekong"),
        aws_secret_access_key=os.environ.get("AWS_SECRET_ACCESS_KEY", "tekong"),
        region_name=os.environ.get("AWS_REGION", "us-east-1"),
        config=Config(signature_version="s3v4"),
    )


def public_url(key: str) -> str:
    """Return the public URL for a bucket key."""
    endpoint = os.environ.get("S3_ENDPOINT", "http://127.0.0.1:9090")
    bucket = os.environ.get("S3_BUCKET", "main")
    return f"{endpoint}/{bucket}/{key}"


def upload_file(local_path: str | Path, key: str) -> str:
    """Upload a file to S3 and return its public URL."""
    local_path = Path(local_path)
    bucket = os.environ.get("S3_BUCKET", "main")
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
) -> dict[str, str]:
    """
    Upload preview PNGs and manifest to S3.

    Args:
        preview_paths: {"2025": Path(...), "2026": Path(...)}
        manifest_path: local path to manifest.json
        frame_ids: {"2025": "spherex-2025-...", "2026": "spherex-2026-..."}

    Returns:
        {"2025": <preview_url>, "2026": <preview_url>, "manifest": <manifest_url>}
    """
    logger.info("Publishing to S3 ...")
    urls: dict[str, str] = {}

    for label, path in preview_paths.items():
        key = f"spherex/{frame_ids[label]}/preview.png"
        urls[label] = upload_file(path, key)

    manifest_key = "spherex/catalog/manifest.json"
    urls["manifest"] = upload_file(manifest_path, manifest_key)

    logger.info(f"Publish complete. Manifest at: {urls['manifest']}")
    return urls
