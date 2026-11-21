"""Verified SPHEREx source identities and anonymous S3 FITS sections."""

import json
import os
import threading
import time
from collections import OrderedDict
from contextlib import contextmanager
from contextvars import ContextVar
from urllib.parse import urlparse

import numpy as np
import s3fs
from align import Rejected, make_output_wcs
from astropy import units as u
from astropy.io import fits
from astropy.wcs import WCS
from botocore.exceptions import BotoCoreError
from region_budget import budget, charge
from wavelength import spectral_wcs

source_blocks: ContextVar[OrderedDict | None] = ContextVar(
    "source_blocks", default=None
)
source_filesystem: ContextVar[dict | None] = ContextVar(
    "source_filesystem", default=None
)
source_lock: ContextVar[threading.Lock | None] = ContextVar("source_lock", default=None)


@contextmanager
def shared_reads():
    block_token = source_blocks.set(OrderedDict())
    fs_token = source_filesystem.set({"fs": None})
    lock_token = source_lock.set(threading.Lock())
    try:
        yield
    finally:
        source_blocks.reset(block_token)
        source_filesystem.reset(fs_token)
        source_lock.reset(lock_token)


QUALITY_BAD_MASK = sum(
    1 << bit
    for bit in (
        0,
        1,
        2,
        6,
        7,
        9,
        10,
        11,
        14,
        15,
        17,
        19,
        20,
        22,
        24,
        25,
        26,
        27,
        28,
        29,
    )
)
MAX_FITS_BYTES = 200 * 1024 * 1024


def validate_url(url):
    parsed = urlparse(url)
    if (
        parsed.scheme != "https"
        or parsed.hostname != "irsa.ipac.caltech.edu"
        or parsed.username
        or parsed.password
    ):
        raise ValueError("Only verified HTTPS IRSA archive URLs are allowed")


def cloud_location(value, url):
    validate_url(url)
    try:
        aws = (json.loads(value) if isinstance(value, str) else value)["aws"]
        expected = urlparse(url).path.removeprefix("/ibe/data/spherex/")
        if (
            aws["bucket_name"] != "nasa-irsa-spherex"
            or aws["region"] != "us-east-1"
            or aws["key"] != expected
            or not expected.startswith(("dr1/level2/", "qr3/level2/"))
            or not expected.endswith(".fits")
            or any(part in ("", ".", "..") for part in expected.split("/"))
        ):
            raise ValueError("Unsupported public SPHEREx S3 location")
        return f"s3://{aws['bucket_name']}/{aws['key']}"
    except (KeyError, TypeError, json.JSONDecodeError) as error:
        raise ValueError("Missing or invalid source cloud_access metadata") from error


def crop_fits(hdul, region, destination):
    image = hdul["IMAGE"]
    source_wcs = WCS(image.header, naxis=2)
    target_wcs, shape = make_output_wcs(region)
    points = np.linspace(-0.5, shape[0] - 0.5, 32)
    x = np.concatenate([points, points, np.full(32, -0.5), np.full(32, shape[1] - 0.5)])
    y = np.concatenate([np.full(32, -0.5), np.full(32, shape[0] - 0.5), points, points])
    ra, dec = target_wcs.all_pix2world(x, y, 0)
    x, y = source_wcs.all_world2pix(ra, dec, 0)
    if not source_wcs.has_celestial or not np.isfinite([x, y]).all():
        raise Rejected("Missing or invalid celestial WCS")
    height, width = image.shape
    # Include the rotated output field and interpolation neighbors, not just its center.
    left, right = (
        max(0, int(np.floor(x.min())) - 2),
        min(width, int(np.ceil(x.max())) + 3),
    )
    bottom, top = (
        max(0, int(np.floor(y.min())) - 2),
        min(height, int(np.ceil(y.max())) + 3),
    )
    if left >= right or bottom >= top:
        raise Rejected("Target region does not overlap the source image")
    yy, xx = np.indices((top - bottom, right - left))
    xx, yy = xx + left, yy + bottom
    lon, lat = source_wcs.all_pix2world(xx, yy, 0)
    tx, ty = target_wcs.all_world2pix(lon, lat, 0)
    inside = (tx >= -0.5) & (tx < shape[1] - 0.5) & (ty >= -0.5) & (ty < shape[0] - 0.5)
    wave, bandwidth = spectral_wcs(image.header, hdul).pixel_to_world(xx, yy)
    wave, bandwidth = wave.to_value(u.um), bandwidth.to_value(u.um)
    usable = inside & np.isfinite(wave) & np.isfinite(bandwidth) & (bandwidth > 0)
    # Detection frames use every calibrated wavelength, so the cutout is kept without the narrow band.
    if not (region.get("detection") and usable.any()) and not any(
        (usable & (wave >= group["min_um"]) & (wave <= group["max_um"])).any()
        for group in region["wavelengths"]
    ):
        raise Rejected("No configured wavelength pixels overlap the atlas")
    section = (slice(bottom, top), slice(left, right))
    output = []
    for hdu in hdul:
        header = hdu.header.copy()
        if isinstance(hdu, fits.ImageHDU) and hdu.shape == image.shape:
            data = hdu.section[section]
            if "CTYPE1" in header:
                header.update(WCS(header, naxis=2).slice(section).to_header(relax=True))
            if "CTYPE1W" in header:
                spectral = spectral_wcs(hdu.header, hdul)
                header.update(spectral.slice(section).to_header(key="W"))
        else:
            data = hdu.data
        # Original lookup tables and other non-image extensions remain intact.
        output.append(type(hdu)(data=data, header=header))
    fits.HDUList(output).writeto(destination, overwrite=True, checksum=True)


def _make_filesystem():
    client_kwargs = {"region_name": "us-east-1"}
    if os.environ.get("AWS_CA_BUNDLE"):
        client_kwargs["verify"] = os.environ["AWS_CA_BUNDLE"]
    filesystem = s3fs.S3FileSystem(
        anon=True,
        endpoint_url="https://s3.us-east-1.amazonaws.com",
        client_kwargs=client_kwargs,
        config_kwargs={
            "connect_timeout": 15,
            "read_timeout": 120,
            "max_pool_connections": 16,
            "retries": {"total_max_attempts": 1},
        },
        default_block_size=1 << 20,
        default_cache_type="blockcache",
    )
    filesystem.retries = 1
    return filesystem


def _get_filesystem():
    holder = source_filesystem.get()
    if holder is None:
        return _make_filesystem()
    lock = source_lock.get()
    if lock is not None:
        with lock:
            if holder["fs"] is None:
                holder["fs"] = _make_filesystem()
            return holder["fs"]
    if holder["fs"] is None:
        holder["fs"] = _make_filesystem()
    return holder["fs"]


def fetch_fits(product, destination, region):
    uri = cloud_location(
        product["source_metadata"].get("cloud_access"), product["source_url"]
    )
    filesystem = _get_filesystem()
    partial = destination.with_suffix(".fits.part")
    for attempt in range(3):
        try:
            with filesystem.open(uri, "rb", cache_options={"maxblocks": 4}) as remote:
                if remote.size > MAX_FITS_BYTES:
                    raise ValueError("Source FITS exceeds the download size limit")
                if (
                    product.get("etag")
                    and remote.details.get("ETag") != product["etag"]
                ):
                    raise ValueError("Source FITS changed after discovery")
                if product.get("etag"):
                    remote.read_kw = {**remote.read_kw, "IfMatch": product["etag"]}

                def fetch_range(start, end):
                    charge("input_bytes", end - start)
                    return remote._fetch_range(start, end)

                if budget.get() is not None:
                    remote.cache.fetcher = fetch_range
                blocks = source_blocks.get()
                if blocks is not None:
                    lock = source_lock.get()
                    identity = (uri, remote.size, remote.details.get("ETag"))
                    if lock is not None:
                        with lock:
                            if identity in blocks:
                                remote.cache = blocks.pop(identity)
                                remote.cache.fetcher = (
                                    fetch_range
                                    if budget.get() is not None
                                    else remote._fetch_range
                                )
                            blocks[identity] = remote.cache
                            # Four sources with four 1 MiB blocks bound shared memory to 16 MiB.
                            while len(blocks) > 4:
                                blocks.popitem(last=False)
                    else:
                        if identity in blocks:
                            remote.cache = blocks.pop(identity)
                            remote.cache.fetcher = (
                                fetch_range
                                if budget.get() is not None
                                else remote._fetch_range
                            )
                        blocks[identity] = remote.cache
                        while len(blocks) > 4:
                            blocks.popitem(last=False)
                with fits.open(remote, memmap=False) as hdul:
                    try:
                        crop_fits(hdul, region, partial)
                    except (KeyError, TypeError, ValueError) as error:
                        if isinstance(error, Rejected):
                            raise
                        raise Rejected(
                            f"Invalid source FITS calibration: {error}"
                        ) from error
            if partial.stat().st_size > MAX_FITS_BYTES:
                raise ValueError("Source cutout exceeds the download size limit")
            partial.replace(destination)
            break
        except (PermissionError, FileNotFoundError):
            raise
        except (OSError, BotoCoreError):
            if attempt == 2:
                raise
            time.sleep(2**attempt)
    return destination
