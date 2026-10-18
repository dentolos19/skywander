"""Bounded, verified source cutouts retained across pipeline runs."""

import fcntl
import hashlib
import json
import logging
import shutil
from pathlib import Path

from config import PIPELINE_VERSION
from inspect_fits import MAX_FITS_BYTES, cloud_location

MAX_CACHE_BYTES = 2 * 1024**3


def cutout_key(product, region):
    geometry = {
        key: region[key]
        for key in ("ra", "dec", "size_deg", "pixel_scale_arcsec", "collection")
    }
    identity = [
        product[key] for key in ("source_id", "source_url", "processing_version")
    ]
    return hashlib.sha256(
        json.dumps([PIPELINE_VERSION, geometry, identity], sort_keys=True).encode()
    ).hexdigest()


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def prune(directory):
    files = sorted(directory.glob("*.fits"), key=lambda path: path.stat().st_mtime_ns)
    total = sum(path.stat().st_size for path in files)
    for path in files:
        if total <= MAX_CACHE_BYTES:
            break
        total -= path.stat().st_size
        path.unlink()
        path.with_suffix(".sha256").unlink(missing_ok=True)


def fetch_cached_fits(product, destination, region, directory, fetch):
    cloud_location(
        product["source_metadata"].get("cloud_access"), product["source_url"]
    )
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    cached = directory / f"{cutout_key(product, region)}.fits"
    checksum = cached.with_suffix(".sha256")
    # Separate local runs may share the cache while holding different catalog locks.
    with (directory / ".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        for partial in directory.glob("*.part"):
            partial.unlink()
        prune(directory)
        hit = (
            cached.is_file()
            and 0 < cached.stat().st_size <= MAX_FITS_BYTES
            and checksum.is_file()
            and checksum.stat().st_size == 64
            and checksum.read_bytes() == digest(cached).encode()
        )
        if not hit:
            cached.unlink(missing_ok=True)
            checksum.unlink(missing_ok=True)
            partial = cached.with_suffix(".part")
            try:
                fetch(product, partial, region)
                if not 0 < partial.stat().st_size <= MAX_FITS_BYTES:
                    raise ValueError(
                        "Cached cutout exceeds the download size limit or is empty"
                    )
                content_hash = digest(partial)
                partial.replace(cached)
                checksum.write_text(content_hash)
            finally:
                partial.unlink(missing_ok=True)
                partial.with_suffix(".fits.part").unlink(missing_ok=True)
        cached.touch()
        shutil.copyfile(cached, destination)
        prune(directory)
    logging.getLogger("run").info(
        "Source cache %s: %s", "hit" if hit else "miss", product["source_id"]
    )
    return hit
