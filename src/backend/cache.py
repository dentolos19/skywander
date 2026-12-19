"""Bounded, verified source cutouts retained across pipeline runs."""

import hashlib
import json
import logging
import shutil
import sys
import threading
from contextlib import contextmanager
from pathlib import Path

from config import PIPELINE_VERSION
from inspect_fits import MAX_FITS_BYTES, cloud_location

if sys.platform == "win32":
    import msvcrt
else:
    import fcntl

MAX_CACHE_BYTES = 2 * 1024**3
_active_lock = threading.Lock()
_active_partials: set[Path] = set()


@contextmanager
def exclusive_lock(path):
    with path.open("a+b") as lock:
        if sys.platform == "win32":
            # Windows locks a byte range; LK_LOCK gives up after ten one-second retries.
            lock.seek(0)
            while True:
                try:
                    msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
                    break
                except OSError:
                    continue
            try:
                yield
            finally:
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            fcntl.flock(lock, fcntl.LOCK_EX)
            yield


def cutout_key(product, region):
    geometry = {
        key: region[key]
        for key in ("ra", "dec", "size_deg", "pixel_scale_arcsec", "collection")
    }
    identity = [
        product[key] for key in ("source_id", "source_url", "processing_version")
    ]
    if product.get("etag"):
        identity.append(product["etag"])
    return hashlib.sha256(
        json.dumps([PIPELINE_VERSION, geometry, identity], sort_keys=True).encode()
    ).hexdigest()


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def prune(directory, *, protected=None):
    entries = []
    for path in directory.glob("*.fits"):
        try:
            stat = path.stat()
        except FileNotFoundError:
            continue
        entries.append((stat.st_mtime_ns, stat.st_size, path))
    entries.sort(key=lambda item: item[0])
    total = sum(size for _, size, _ in entries)
    for _, size, path in entries:
        if total <= MAX_CACHE_BYTES:
            break
        if protected is not None and path == protected:
            continue
        total -= size
        path.unlink(missing_ok=True)
        path.with_suffix(".sha256").unlink(missing_ok=True)


def fetch_cached_fits(product, destination, region, directory, fetch):
    cloud_location(
        product["source_metadata"].get("cloud_access"), product["source_url"]
    )
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    key = cutout_key(product, region)
    cached = directory / f"{key}.fits"
    checksum = cached.with_suffix(".sha256")
    partial = cached.with_suffix(".part")
    nested_partial = partial.with_suffix(".fits.part")
    # Global lock covers only fast metadata cleanup and LRU pruning; per-key lock allows
    # distinct sources to download concurrently while deduplicating identical keys.
    with exclusive_lock(directory / ".lock"):
        with _active_lock:
            active = set(_active_partials)
        for stale in directory.glob("*.part"):
            if stale.resolve() not in active:
                stale.unlink(missing_ok=True)
        prune(directory, protected=cached)
    with exclusive_lock(directory / f"{key}.lock"):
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
            tracked = {partial.resolve(), nested_partial.resolve()}
            with _active_lock:
                _active_partials.update(tracked)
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
                nested_partial.unlink(missing_ok=True)
                with _active_lock:
                    _active_partials.difference_update(tracked)
        cached.touch()
        shutil.copyfile(cached, destination)
    with exclusive_lock(directory / ".lock"):
        prune(directory, protected=cached)
    logging.getLogger(__name__).info(
        "Source cache %s: %s", "hit" if hit else "miss", product["source_id"]
    )
    return hit
