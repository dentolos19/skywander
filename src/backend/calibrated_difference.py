"""On-demand, independently observed, surface-brightness difference products."""

from __future__ import annotations

import io
import json
import logging
import math
import os
import re
from collections import Counter
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from urllib.parse import urlparse

import numpy as np
import s3fs
from align import make_output_wcs
from astropy import units as u
from astropy.io import fits
from astropy.time import Time
from astropy.wcs import WCS
from botocore.exceptions import BotoCoreError, ClientError
from discover import discover, json_value
from inspect_fits import MAX_FITS_BYTES, QUALITY_BAD_MASK, cloud_location
from observation_index import BUCKET, public_s3
from PIL import Image
from region_budget import LeaseLost, WorkLimit
from scipy import ndimage, sparse
from spectrum import BAD_BITS, latest_exposures, pixel_model

LOG = logging.getLogger(__name__)
ALGORITHM = "difference-2"
CHANNEL_KEY = "{release}/spectral_channels/cal-sch-v2-2026-229/spectral_channels_spx_cal-sch-v2-2026-229.fits"
CALIBRATION_KEY = "{release}/spectral_wcs/cal-swcs-v5-2026-191/{detector}/spectral_wcs_D{detector}_spx_cal-swcs-v5-2026-191.fits"
MAX_CANDIDATES = 12
PAD = 5
MAX_WAVE_OFFSET_FWHM = 0.1
MAX_BANDWIDTH_OFFSET = 0.1
MIN_OVERLAP = 25


class UnusableSource(ValueError):
    """A valid source cannot support a trustworthy difference in this field."""


def validate(params):
    """Validate untrusted persisted parameters before accessing source data."""
    if not isinstance(params, dict) or params.get("kind") != "difference":
        raise ValueError("Invalid difference request.")
    ra, dec, size, channel = (
        params.get(key) for key in ("ra", "dec", "size_deg", "channel")
    )
    if (
        any(
            type(value) not in (int, float) or not math.isfinite(value)
            for value in (ra, dec, size)
        )
        or not 0 <= ra <= 360
        or not -90 <= dec <= 90
        or not 0.05 <= size <= 0.1
        or type(channel) is not int
        or not 0 <= channel < 102
        or channel in (50, 51)
    ):
        raise ValueError("Invalid difference region or channel.")
    intervals = []
    for name in ("epoch_a", "epoch_b"):
        epoch = params.get(name)
        if not isinstance(epoch, dict):
            raise TypeError("Provide two observation intervals.")
        try:
            if not all(
                isinstance(epoch.get(key), str)
                and re.fullmatch(r"\d{4}-\d{2}-\d{2}", epoch[key])
                for key in ("start_date", "end_date")
            ):
                raise ValueError
            start = date.fromisoformat(epoch["start_date"])
            end = date.fromisoformat(epoch["end_date"])
        except (TypeError, ValueError, KeyError) as error:
            raise ValueError("Invalid observation dates.") from error
        if end < start or (end - start).days >= 31:
            raise ValueError("Each observation interval must contain at most 31 days.")
        intervals.append(
            (
                datetime.combine(start, time.min, UTC),
                datetime.combine(end + timedelta(days=1), time.min, UTC),
            )
        )
    if (
        intervals[0][1] > intervals[1][0]
        or (intervals[1][1] - intervals[0][0]).days > 400
    ):
        raise ValueError("Choose ordered, non-overlapping epochs within 400 days.")
    return intervals


def object_bytes(client, key, quota, maximum):
    quota.check()
    head = client.head_object(Bucket=BUCKET, Key=key)
    size, etag = int(head["ContentLength"]), head["ETag"]
    if not 0 < size <= maximum or not etag:
        raise ValueError("An archive calibration has an invalid size or revision.")
    quota.charge("input_bytes", size)
    response = client.get_object(Bucket=BUCKET, Key=key, IfMatch=etag)
    try:
        data = response["Body"].read(maximum + 1)
    finally:
        response["Body"].close()
    if len(data) != size:
        raise ValueError("An archive calibration was incomplete.")
    return data, etag


def load_channel(client, release, channel, quota):
    key = CHANNEL_KEY.format(release=release)
    data, etag = object_bytes(client, key, quota, 8 * 1024**2)
    with fits.open(io.BytesIO(data), memmap=False) as hdul:
        channel_map = np.asarray(hdul["CHANNEL_MAP"].data).copy()
        rows = hdul["SPECTRAL_CHANNELS"].data
        if (
            channel_map.shape != (2040, 2040)
            or len(rows) != 102
            or hdul["CHANNEL_MAP"].header.get("DETCOORD") != "sky"
            or hdul["CHANNEL_MAP"].header.get("DETECTOR") != "ALL"
        ):
            raise ValueError("Unsupported spectral-channel calibration.")
        row = rows[channel]
        detector, subchannel = int(row["DETECTOR"]), int(row["SUBCHAN"])
        if detector != channel // 17 + 1 or subchannel != channel % 17 + 1:
            raise ValueError("Spectral-channel calibration order is invalid.")
        table = hdul["SPECTRAL_CHANNELS"]
        low, high, center = (
            float(row[name]) * u.Unit(table.columns[name].unit).to(u.um)
            for name in ("WL_MIN", "WL_MAX", "WAVELENGTH")
        )
        if (
            not np.isfinite([low, high, center]).all()
            or not 0 < low <= center <= high
            or low == high
        ):
            raise ValueError("Spectral-channel boundaries are invalid.")
        return {
            "map": channel_map,
            "detector": detector,
            "subchannel": subchannel,
            "low": low,
            "high": high,
            "center": center,
            "key": key,
            "etag": etag,
        }


def load_calibration(client, release, detector, quota):
    key = CALIBRATION_KEY.format(release=release, detector=detector)
    data, etag = object_bytes(client, key, quota, 40 * 1024**2)
    with fits.open(io.BytesIO(data), memmap=False) as hdul:
        wave = np.asarray(hdul["CWAVE"].data, dtype=np.float32).copy()
        bandwidth = np.asarray(hdul["CBAND"].data, dtype=np.float32).copy()
        table = {
            name: np.asarray(hdul["WCS-WAVE"].data[name]).copy()
            for name in ("X", "Y", "VALUES")
        }
        if wave.shape != (2040, 2040) or bandwidth.shape != wave.shape:
            raise ValueError("Unsupported per-pixel wavelength calibration.")
        for name in ("CWAVE", "CBAND", "WCS-WAVE"):
            header = hdul[name].header
            if header.get("DETCOORD") != "sky" or str(header.get("DETECTOR")) != str(
                detector
            ):
                raise ValueError(
                    "Wavelength calibration detector coordinates do not match."
                )
        wave *= u.Unit(hdul["CWAVE"].header["BUNIT"]).to(u.um)
        bandwidth *= u.Unit(hdul["CBAND"].header["BUNIT"]).to(u.um)
    return {
        "wave": wave,
        "bandwidth": bandwidth,
        "table": table,
        "key": key,
        "etag": etag,
    }


def interpolation(shape, coordinates, valid):
    """Sparse bilinear input-to-sky operator, requiring every contributing pixel."""
    sy, sx = coordinates
    height, width = valid.shape
    left, top = np.floor(sx).astype(int), np.floor(sy).astype(int)
    dx, dy = sx - left, sy - top
    output = sx.size
    rows, cols, weights = [], [], []
    good = np.isfinite(sx) & np.isfinite(sy)
    for ox, oy, coefficient in (
        (0, 0, (1 - dx) * (1 - dy)),
        (1, 0, dx * (1 - dy)),
        (0, 1, (1 - dx) * dy),
        (1, 1, dx * dy),
    ):
        xx, yy = left + ox, top + oy
        inside = (xx >= 0) & (xx < width) & (yy >= 0) & (yy < height)
        safe_x, safe_y = np.clip(xx, 0, width - 1), np.clip(yy, 0, height - 1)
        required = coefficient > 1e-12
        good &= ~required | (inside & valid[safe_y, safe_x])
        used = required & inside
        indices = np.flatnonzero(used.ravel())
        rows.extend(indices.tolist())
        cols.extend(
            (safe_y.ravel()[indices] * width + safe_x.ravel()[indices]).tolist()
        )
        weights.extend(coefficient.ravel()[indices].tolist())
    matrix = sparse.csr_matrix((weights, (rows, cols)), shape=(output, height * width))
    return matrix, good.reshape(shape)


def convolution(shape, kernel, valid):
    """Convolution operator and mask: no invalid native sky sample may contribute."""
    height, width = shape
    offsets = np.argwhere(np.abs(kernel) > 1e-12) - np.array(kernel.shape) // 2
    support = np.abs(kernel) > 1e-12
    good = ndimage.binary_erosion(valid, structure=support[::-1, ::-1], border_value=0)
    y, x = np.nonzero(good)
    rows, cols, weights = [], [], []
    for oy, ox in offsets:
        rows.extend((y * width + x).tolist())
        cols.extend(((y - oy) * width + x - ox).tolist())
        weights.extend(
            np.full(
                len(x), kernel[oy + kernel.shape[0] // 2, ox + kernel.shape[1] // 2]
            ).tolist()
        )
    return sparse.csr_matrix(
        (weights, (rows, cols)), shape=(height * width, height * width)
    ), good


def psf_kernel(hdul, output_wcs, source_wcs, side):
    """Use the center's calibrated ePSF; source_frame masks other detector zones."""
    header = hdul["EPSF"].header
    if (
        header.get("DETCOORD") != "sky"
        or str(header.get("DETECTOR")) != str(hdul["IMAGE"].header.get("DETECTOR"))
        or header.get("OVSMPX") != 5
        or header.get("OVSMPY") != 5
    ):
        raise ValueError("Unsupported effective PSF detector coordinates or sampling.")
    table = hdul["EPSF"].data
    if table is None or not len(table):
        raise UnusableSource("The source has no usable effective PSF.")
    centers = np.column_stack((table["XCENTER"], table["YCENTER"]))
    if not np.isfinite(centers).all():
        raise UnusableSource("The source PSF locations are invalid.")
    center = (side - 1) / 2
    positions = np.array(
        [
            [center, center],
            [-PAD, -PAD],
            [-PAD, side - 1 + PAD],
            [side - 1 + PAD, -PAD],
            [side - 1 + PAD, side - 1 + PAD],
        ]
    )
    ra, dec = output_wcs.all_pix2world(positions[:, 0], positions[:, 1], 0)
    px, py = source_wcs.all_world2pix(ra, dec, 0, quiet=True)
    native = np.column_stack((px, py))
    if not np.isfinite(native).all():
        raise UnusableSource("The source PSF cannot be aligned.")
    zones = np.argmin(
        ((native[:, None, :] - centers[None, :, :]) ** 2).sum(axis=2), axis=1
    )
    psf = np.asarray(table["EPSF"][zones[0]], dtype=float).reshape(33, 33)
    if not np.isfinite(psf).all() or psf.sum() <= 0:
        raise UnusableSource("The source effective PSF is invalid.")
    model = pixel_model(psf / psf.sum(), (0.0, 0.0))
    if not np.isfinite(model).all() or model.sum() <= 0:
        raise UnusableSource("The source effective PSF is invalid.")
    offsets = np.arange(-10, 11)
    dy, dx = np.meshgrid(offsets, offsets, indexing="ij")
    ra, dec = output_wcs.all_pix2world(center + dx, center + dy, 0)
    x, y = source_wcs.all_world2pix(ra, dec, 0, quiet=True)
    sampled = ndimage.map_coordinates(
        model,
        [y - native[0, 1] + 10, x - native[0, 0] + 10],
        order=1,
        mode="constant",
        cval=0,
    )
    # Tiny interpolation negatives are numerical ringing, not negative photon flux.
    sampled = np.maximum(sampled, 0)
    total = sampled.sum()
    kernel = sampled[10 - PAD : 11 + PAD, 10 - PAD : 11 + PAD]
    if not np.isfinite(total) or total <= 0 or kernel.sum() < 0.995 * total:
        raise UnusableSource("The effective PSF does not fit the bounded kernel.")
    for radius in range(1, PAD + 1):
        cropped = sampled[10 - radius : 11 + radius, 10 - radius : 11 + radius]
        if cropped.sum() >= 0.995 * total:
            kernel = cropped
            break
    retained = float(kernel.sum() / total)
    kernel = kernel / kernel.sum()
    return kernel, int(zones[0]), retained


def psf_mask(hdul, section, zone):
    centers = np.column_stack(
        (hdul["EPSF"].data["XCENTER"], hdul["EPSF"].data["YCENTER"])
    )
    y, x = np.mgrid[section[0], section[1]]
    from scipy.spatial import KDTree

    return (
        KDTree(centers)
        .query(np.column_stack((x.ravel(), y.ravel())))[1]
        .reshape(x.shape)
        == zone
    )


def source_frame(product, channel, calibration, client, filesystem, region, quota):
    """Read a bounded original-detector crop and keep its detector coordinates."""
    uri = cloud_location(
        product["source_metadata"].get("cloud_access"), product["source_url"]
    )
    if product["source_id"] != uri:
        raise ValueError("The source identity does not match its public S3 location.")
    key = uri.removeprefix(f"s3://{BUCKET}/")
    head = client.head_object(Bucket=BUCKET, Key=key)
    etag, size = head["ETag"], int(head["ContentLength"])
    if not etag or not 0 < size <= MAX_FITS_BYTES:
        raise ValueError("The source FITS has an invalid size or revision.")
    indexed = product["source_metadata"].get("index_etag")
    if (indexed and indexed != etag) or (
        product.get("etag") and product["etag"] != etag
    ):
        raise ValueError("The source changed after discovery. Refresh the analysis.")
    output_wcs, shape = make_output_wcs(region)
    side = shape[0]
    padded_shape = (side + 2 * PAD, side + 2 * PAD)
    y, x = np.indices(padded_shape, dtype=float)
    ra, dec = output_wcs.all_pix2world(x - PAD, y - PAD, 0)
    with filesystem.open(
        f"{BUCKET}/{key}", "rb", cache_options={"maxblocks": 4}
    ) as remote:
        if remote.size != size or remote.details.get("ETag") != etag:
            raise ValueError("The source changed after discovery.")
        remote.read_kw = {**remote.read_kw, "IfMatch": etag}
        fetch = remote._fetch_range

        def charge_range(start, end):
            quota.charge("input_bytes", end - start)
            return fetch(start, end)

        remote.cache.fetcher = charge_range
        with fits.open(remote, memmap=False, use_fsspec=False) as hdul:
            for name in ("X", "Y", "VALUES"):
                source_table = np.asarray(hdul["WCS-WAVE"].data[name])
                if not np.array_equal(
                    source_table, calibration["table"][name], equal_nan=True
                ):
                    raise ValueError(
                        "The source wavelength calibration does not match the verified calibration file."
                    )
            image = hdul["IMAGE"]
            if int(image.header["DETECTOR"]) != channel["detector"]:
                raise ValueError("The source detector does not match its channel.")
            if (
                image.header.get("DETCOORD") != "sky"
                or image.shape != (2040, 2040)
                or image.header.get("OBSID") != product["observation_id"]
                or image.header.get("TIMESYS") != "UTC"
            ):
                raise ValueError(
                    "The source FITS identity or detector coordinates do not match."
                )
            observed = Time(
                float(image.header["MJD-OBS"]), format="mjd", scale="utc"
            ).to_datetime(timezone=UTC)
            if abs((observed - product["observed_at"]).total_seconds()) > 1:
                raise ValueError(
                    "The source FITS observation time does not match discovery."
                )
            if "observation_start" in region and not (
                region["observation_start"] <= observed < region["observation_end"]
            ):
                raise ValueError(
                    "The source FITS observation time is outside its epoch."
                )
            wcs = WCS(image.header, naxis=2)
            if not wcs.has_celestial:
                raise UnusableSource("The source has no celestial WCS.")
            kernel, zone, psf_retained = psf_kernel(hdul, output_wcs, wcs, side)
            sx, sy = wcs.all_world2pix(ra, dec, 0, quiet=True)
            finite = (
                np.isfinite(sx)
                & np.isfinite(sy)
                & (np.abs(sx) < 1e6)
                & (np.abs(sy) < 1e6)
            )
            if not finite.any():
                raise UnusableSource("The source does not overlap this region.")
            x0 = max(0, int(np.floor(sx[finite].min())) - 1)
            x1 = min(image.shape[1], int(np.ceil(sx[finite].max())) + 2)
            y0 = max(0, int(np.floor(sy[finite].min())) - 1)
            y1 = min(image.shape[0], int(np.ceil(sy[finite].max())) + 2)
            if x0 >= x1 or y0 >= y1:
                raise UnusableSource("The source does not overlap this region.")
            section = (slice(y0, y1), slice(x0, x1))
            image_unit = u.Unit(image.header["BUNIT"]).to(u.MJy / u.sr)
            var_unit = u.Unit(hdul["VARIANCE"].header["BUNIT"]).to((u.MJy / u.sr) ** 2)
            zodi_unit = u.Unit(hdul["ZODI"].header["BUNIT"]).to(u.MJy / u.sr)
            data = np.asarray(image.section[section], dtype=float) * image_unit
            variance = (
                np.asarray(hdul["VARIANCE"].section[section], dtype=float) * var_unit
            )
            zodi = np.asarray(hdul["ZODI"].section[section], dtype=float) * zodi_unit
            flags = np.asarray(hdul["FLAGS"].section[section]).astype(np.int64)
            calibrated_zone = psf_mask(hdul, section, zone)
    wave = calibration["wave"][section]
    bandwidth = calibration["bandwidth"][section]
    selected = channel["map"][section] == channel["subchannel"]
    valid = (
        selected
        & calibrated_zone
        & np.isfinite(data)
        & np.isfinite(zodi)
        & np.isfinite(variance)
        & (variance > 0)
        & np.isfinite(wave)
        & (wave > 0)
        & np.isfinite(bandwidth)
        & (bandwidth > 0)
        & ((flags & (QUALITY_BAD_MASK | BAD_BITS)) == 0)
    )
    coordinates = (np.where(finite, sy - y0, -2), np.where(finite, sx - x0, -2))
    operator, good = interpolation(padded_shape, coordinates, valid)
    if not good.any():
        raise UnusableSource("This exposure has no usable channel pixels in the field.")

    def project(value):
        return np.asarray(operator @ np.nan_to_num(value, nan=0).ravel()).reshape(
            padded_shape
        )

    return {
        "operator": operator,
        "valid": good,
        "image": (data - zodi).ravel(),
        "variance": variance.ravel(),
        "wave": project(wave),
        "bandwidth": project(bandwidth),
        "kernel": kernel,
        "zone": zone,
        "psf_retained_fraction": psf_retained,
        "source": {
            "uri": uri,
            "etag": etag,
            "observed_at": observed.isoformat(),
            "observation_id": product["observation_id"],
            "processing_version": product["processing_version"],
            "detector": channel["detector"],
            "discovery_source": product["source_metadata"].get("discovery_source"),
            "index_complete": product["source_metadata"].get("index_complete"),
        },
    }


def star_peaks(image, variance, mask):
    """Identify isolated, positive high-S/N peaks for local consistency checks."""
    usable = mask & np.isfinite(image) & np.isfinite(variance) & (variance > 0)
    if usable.sum() < MIN_OVERLAP:
        return []
    background = float(np.median(image[usable]))
    signal = np.where(usable, image - background, 0.0)
    neighborhood = ndimage.binary_erosion(
        usable, structure=np.ones((3, 3)), border_value=0
    )
    maxima = signal == ndimage.maximum_filter(signal, size=5, mode="constant")
    peaks = np.argwhere(
        neighborhood & maxima & (signal > 5 * np.sqrt(np.maximum(variance, 0)))
    )
    result = []
    for y, x in peaks:
        local = np.maximum(signal[y - 1 : y + 2, x - 1 : x + 2], 0)
        flux = float(local.sum())
        if flux <= 0:
            continue
        yy, xx = np.indices((3, 3))
        result.append(
            (
                float(y - 1 + (local * yy).sum() / flux),
                float(x - 1 + (local * xx).sum() / flux),
                flux,
            )
        )
    return result


def validate_registration(a, b, var_a, var_b, mask):
    """Fail closed unless independent point sources agree in position and flux."""
    first, second = star_peaks(a, var_a, mask), star_peaks(b, var_b, mask)
    pairs = []
    for y, x, flux in first:
        distances = np.array(
            [math.hypot(y - other[0], x - other[1]) for other in second]
        )
        if not len(distances):
            break
        nearest = int(np.argmin(distances))
        if distances[nearest] <= 1.0:
            other = second[nearest]
            pairs.append((y - other[0], x - other[1], flux, other[2], nearest, y, x))
    # Ambiguous pairings do not establish an astrometric solution.
    if len(pairs) < 3 or len({pair[4] for pair in pairs}) != len(pairs):
        raise UnusableSource(
            "At least three distinct matched stars are needed to verify alignment."
        )
    offsets = np.array([[pair[0], pair[1]] for pair in pairs])
    median = np.median(offsets, axis=0)
    scatter = float(np.sqrt(np.mean(np.sum((offsets - median) ** 2, axis=1))))
    offset = float(np.linalg.norm(median))
    ratio = float(np.median([pair[3] / pair[2] for pair in pairs]))
    if offset > 0.35 or scatter > 0.35:
        raise UnusableSource(
            "The local WCS alignment did not pass the star-position check."
        )
    if not 0.8 <= ratio <= 1.2:
        raise UnusableSource("The local stellar brightness scales did not agree.")
    background_a = float(np.median(a[mask]))
    background_b = float(np.median(b[mask]))
    shape_errors = []
    for _dy, _dx, _flux_a, _flux_b, nearest, y, x in pairs:
        yy, xx = round(y), round(x)
        by, bx = round(second[nearest][0]), round(second[nearest][1])
        if (
            min(yy, xx, by, bx) < 2
            or yy + 2 >= a.shape[0]
            or by + 2 >= b.shape[0]
            or xx + 2 >= a.shape[1]
            or bx + 2 >= b.shape[1]
        ):
            continue
        mask_a = mask[yy - 2 : yy + 3, xx - 2 : xx + 3]
        mask_b = mask[by - 2 : by + 3, bx - 2 : bx + 3]
        if not mask_a.all() or not mask_b.all():
            continue
        pa = np.maximum(a[yy - 2 : yy + 3, xx - 2 : xx + 3] - background_a, 0)
        pb = np.maximum(b[by - 2 : by + 3, bx - 2 : bx + 3] - background_b, 0)
        if pa.sum() > 0 and pb.sum() > 0:
            shape_errors.append(
                float(0.5 * np.abs(pa / pa.sum() - pb / pb.sum()).sum())
            )
    if len(shape_errors) < 3:
        raise UnusableSource(
            "At least three complete matched stars are needed to verify PSF matching."
        )
    psf_residual = float(np.median(shape_errors))
    if not np.isfinite(psf_residual) or psf_residual > 0.25:
        raise UnusableSource("The local stellar PSF shapes did not agree.")
    return {
        "matched_stars": len(pairs),
        "median_offset_pixels": offset,
        "scatter_pixels": scatter,
        "median_flux_ratio": ratio,
        "median_psf_residual": psf_residual,
    }


def difference_pair(a, b, shape):
    """Cross-convolve two aligned epochs and retain their native-noise operators."""
    if a["source"]["uri"] == b["source"]["uri"] or (
        a["source"]["observation_id"] == b["source"]["observation_id"]
        and a["source"]["detector"] == b["source"]["detector"]
    ):
        raise ValueError("Epochs must use independent observations.")
    ca, good_a = convolution(shape, b["kernel"], a["valid"])
    cb, good_b = convolution(shape, a["kernel"], b["valid"])
    # Compose before squaring so shared native pixels retain their covariance.
    ta, tb = ca @ a["operator"], cb @ b["operator"]
    image_a = np.asarray(ta @ np.nan_to_num(a["image"], nan=0)).reshape(shape)
    image_b = np.asarray(tb @ np.nan_to_num(b["image"], nan=0)).reshape(shape)
    variance_a = np.asarray(ta.power(2) @ np.nan_to_num(a["variance"], nan=0)).reshape(
        shape
    )
    variance_b = np.asarray(tb.power(2) @ np.nan_to_num(b["variance"], nan=0)).reshape(
        shape
    )
    wave_a = np.asarray(ca @ np.nan_to_num(a["wave"], nan=0).ravel()).reshape(shape)
    wave_b = np.asarray(cb @ np.nan_to_num(b["wave"], nan=0).ravel()).reshape(shape)
    band_a = np.asarray(ca @ np.nan_to_num(a["bandwidth"], nan=0).ravel()).reshape(
        shape
    )
    band_b = np.asarray(cb @ np.nan_to_num(b["bandwidth"], nan=0).ravel()).reshape(
        shape
    )
    band = np.minimum(band_a, band_b)
    valid = (
        good_a
        & good_b
        & np.isfinite(image_a)
        & np.isfinite(image_b)
        & np.isfinite(variance_a)
        & (variance_a > 0)
        & np.isfinite(variance_b)
        & (variance_b > 0)
        & np.isfinite(wave_a)
        & np.isfinite(wave_b)
        & np.isfinite(band)
        & (band > 0)
        & (np.abs(wave_a - wave_b) <= MAX_WAVE_OFFSET_FWHM * band)
        & (np.abs(band_a - band_b) <= MAX_BANDWIDTH_OFFSET * band)
    )
    if valid.sum() < MIN_OVERLAP:
        raise UnusableSource("No usable overlapping calibrated channel pixels.")
    registration = validate_registration(
        image_a, image_b, variance_a, variance_b, valid
    )
    # Zodiacal models are subtracted before interpolation. Remove a residual local constant,
    # but record it: spatially varying backgrounds and model errors remain systematic.
    background = float(np.median((image_b - image_a)[valid]))
    difference = np.where(valid, image_b - image_a - background, np.nan)
    variance = np.where(valid, variance_a + variance_b, np.nan)
    return {
        "image": difference,
        "variance": variance,
        "valid": valid,
        "registration": registration,
        "background_offset_mjy_sr": background,
        "max_wave_offset_fwhm": float(
            np.max(np.abs(wave_a[valid] - wave_b[valid]) / band[valid])
        ),
        "max_bandwidth_offset": float(
            np.max(np.abs(band_a[valid] - band_b[valid]) / band[valid])
        ),
    }


def sample_sources(products):
    ordered = latest_exposures(products)
    if len(ordered) <= MAX_CANDIDATES:
        return ordered
    indices = np.linspace(0, len(ordered) - 1, MAX_CANDIDATES, dtype=int)
    return [ordered[index] for index in indices]


def source_revision(client, product, interval, detector, quota):
    quota.check()
    observed = product.get("observed_at")
    if isinstance(observed, str):
        observed = datetime.fromisoformat(observed)
    if (
        not isinstance(observed, datetime)
        or observed.utcoffset() != timedelta(0)
        or not interval[0] <= observed < interval[1]
    ):
        raise ValueError("An exposure lies outside its frozen epoch.")
    if product.get("detector") != detector:
        raise ValueError("An exposure does not match the requested detector.")
    uri = cloud_location(
        product["source_metadata"].get("cloud_access"), product["source_url"]
    )
    if product.get("source_id") != uri:
        raise ValueError("The source identity does not match its public S3 location.")
    key = uri.removeprefix(f"s3://{BUCKET}/")
    head = client.head_object(Bucket=BUCKET, Key=key)
    etag, size = head["ETag"], int(head["ContentLength"])
    if not etag or not 0 < size <= MAX_FITS_BYTES:
        raise ValueError("The source FITS has an invalid size or revision.")
    if product.get("etag") and product["etag"] != etag:
        raise ValueError("A frozen source revision has changed.")
    indexed = product["source_metadata"].get("index_etag")
    if indexed and indexed != etag:
        raise ValueError("The source changed after indexing.")
    return {**product, "observed_at": observed, "etag": etag}


def product_files(result, wcs, region, channel, epochs, calibrations, directory):
    """Write physical FITS arrays plus an explicitly scaled display PNG."""
    directory.mkdir(parents=True, exist_ok=True)
    image = result["image"][PAD:-PAD, PAD:-PAD]
    variance = result["variance"][PAD:-PAD, PAD:-PAD]
    valid = result["valid"][PAD:-PAD, PAD:-PAD]
    if valid.sum() < MIN_OVERLAP:
        raise UnusableSource(
            "Too little validated overlap remains in the requested field."
        )
    header = wcs.to_header()
    primary = fits.PrimaryHDU()
    primary.header["ALGORITM"] = ALGORITHM
    primary.header["HISTORY"] = "One independent exposure per epoch; B minus A."
    primary.header["HISTORY"] = (
        "Statistical variance assumes independent native pixels; systematics excluded."
    )
    primary.header["HISTORY"] = (
        "Passbands are similar, not identical; local ePSF and registration checks apply."
    )
    image_hdu = fits.ImageHDU(
        np.asarray(image, dtype=np.float32), header=header, name="DIFFERENCE"
    )
    image_hdu.header["BUNIT"] = "MJy/sr"
    variance_hdu = fits.ImageHDU(
        np.asarray(variance, dtype=np.float32), header=header, name="VARIANCE"
    )
    variance_hdu.header["BUNIT"] = "(MJy/sr)^2"
    valid_hdu = fits.ImageHDU(valid.astype(np.uint8), header=header, name="VALID")
    provenance = {
        "region": region,
        "channel": channel,
        "epochs": epochs,
        "calibrations": calibrations,
        "registration": result["registration"],
        "background_offset_mjy_sr": result["background_offset_mjy_sr"],
    }
    encoded = json.dumps(
        provenance, sort_keys=True, separators=(",", ":"), allow_nan=False
    )
    column = fits.Column(name="JSON", format=f"{len(encoded)}A", array=[encoded])
    fits.HDUList(
        [
            primary,
            image_hdu,
            variance_hdu,
            valid_hdu,
            fits.BinTableHDU.from_columns([column], name="PROVENANCE"),
        ]
    ).writeto(directory / "difference.fits", overwrite=True, checksum=True)
    values = image[valid]
    scale = float(np.percentile(np.abs(values), 99))
    if not np.isfinite(scale) or scale <= 0:
        scale = 1.0
    normalized = np.clip(np.nan_to_num(image, nan=0.0) / scale, -1, 1)
    rgba = np.zeros((*image.shape, 4), dtype=np.uint8)
    rgba[..., 0] = (np.maximum(normalized, 0) * 255).astype(np.uint8)
    rgba[..., 1] = (np.maximum(-normalized, 0) * 255).astype(np.uint8)
    rgba[..., 2] = rgba[..., 1]
    rgba[..., 3] = valid.astype(np.uint8) * 255
    Image.fromarray(np.flipud(rgba)).save(directory / "difference.png")
    return scale, int(valid.sum()), float(valid.mean())


def image_corners(wcs, shape):
    height, width = shape
    px = [-0.5, width - 0.5, width - 0.5, -0.5]
    py = [height - 0.5, height - 0.5, -0.5, -0.5]
    ra, dec = wcs.all_pix2world(px, py, 0)
    return [[float(r), float(d)] for r, d in zip(ra, dec, strict=True)]


def run_difference(params, quota, directory: Path):
    intervals = validate(params)
    region = {
        "ra": params["ra"] % 360,
        "dec": params["dec"],
        "size_deg": params["size_deg"],
        "pixel_scale_arcsec": 6.2,
        "collection": "spherex_dr1_qr3",
    }
    channel_index = params["channel"]
    client = public_s3()
    quota.stage("discovering")
    base = load_channel(client, "dr1", channel_index, quota)
    detector = f"SPHEREx-D{base['detector']}"
    wavelength = {
        "id": f"channel-{channel_index}",
        "min_um": base["low"],
        "max_um": base["high"],
    }
    identity = {
        "kind": "difference",
        **{key: region[key] for key in ("ra", "dec", "size_deg")},
        "channel": channel_index,
        "epoch_a": {key: params["epoch_a"][key] for key in ("start_date", "end_date")},
        "epoch_b": {key: params["epoch_b"][key] for key in ("start_date", "end_date")},
    }
    frozen = params.get("_inventory")
    if frozen is not None:
        if (
            not isinstance(frozen, dict)
            or frozen.get("algorithm") != ALGORITHM
            or frozen.get("parameters") != identity
        ):
            raise ValueError(
                "The frozen difference inventory is incompatible with this request."
            )
        inventories, totals = frozen.get("samples"), frozen.get("candidate_counts")
        if (
            not isinstance(inventories, list)
            or len(inventories) != 2
            or not isinstance(totals, list)
            or len(totals) != 2
            or any(
                not isinstance(items, list) or len(items) > MAX_CANDIDATES
                for items in inventories
            )
            or any(
                type(total) is not int or total < len(items)
                for total, items in zip(totals, inventories, strict=True)
            )
            or any(
                not isinstance(item, dict)
                or not isinstance(item.get("etag"), str)
                or not item["etag"]
                for items in inventories
                for item in items
            )
        ):
            raise ValueError("The frozen difference inventory is invalid.")
    else:
        inventories, totals = [], []
        for start, end in intervals:
            quota.check()
            products = discover(
                {**region, "id": "difference", "start": start, "end": end}, wavelength
            )
            selected = latest_exposures(
                [item for item in products if item["detector"] == detector]
            )
            totals.append(len(selected))
            inventories.append(sample_sources(selected))
    inventories = [
        [
            source_revision(client, product, interval, detector, quota)
            for product in sample
        ]
        for sample, interval in zip(inventories, intervals, strict=True)
    ]
    channels = {"dr1": base}
    calibrations = {}
    for product in (item for sample in inventories for item in sample):
        uri = product["source_id"]
        release = urlparse(uri).path.lstrip("/").split("/", 1)[0]
        if release not in ("dr1", "qr3"):
            raise ValueError("Unsupported source release.")
        if release not in channels:
            channels[release] = load_channel(client, release, channel_index, quota)
            if (
                channels[release]["detector"] != base["detector"]
                or channels[release]["subchannel"] != base["subchannel"]
                or any(
                    channels[release][key] != base[key]
                    for key in ("low", "high", "center")
                )
                or not np.array_equal(channels[release]["map"], base["map"])
            ):
                raise ValueError("Release channel maps do not agree.")
        if release not in calibrations:
            calibrations[release] = load_calibration(
                client, release, base["detector"], quota
            )
    revisions = {
        "channels": {release: value["etag"] for release, value in channels.items()},
        "spectral": {release: value["etag"] for release, value in calibrations.items()},
    }
    if frozen is not None and frozen.get("calibration_revisions") != revisions:
        raise ValueError("A frozen calibration revision has changed.")
    inventory = {
        "algorithm": ALGORITHM,
        "parameters": identity,
        "candidate_counts": totals,
        "samples": json_value(inventories),
        "calibration_revisions": revisions,
    }
    quota.stage("reading", {"discovered": sum(totals)}, inventory)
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
            "retries": {"total_max_attempts": 1},
        },
        default_block_size=1 << 20,
        default_cache_type="blockcache",
    )
    prepared = []
    failures = []
    exclusions = []
    for inventory, interval in zip(inventories, intervals, strict=True):
        frames = []
        sample = inventory
        reasons = Counter()
        for product in sample:
            quota.check()
            uri = cloud_location(
                product["source_metadata"].get("cloud_access"), product["source_url"]
            )
            release = urlparse(uri).path.lstrip("/").split("/", 1)[0]
            if release not in ("dr1", "qr3"):
                raise ValueError("Unsupported source release.")
            try:
                frames.append(
                    source_frame(
                        product,
                        channels[release],
                        calibrations[release],
                        client,
                        filesystem,
                        {
                            **region,
                            "observation_start": interval[0],
                            "observation_end": interval[1],
                        },
                        quota,
                    )
                )
            except UnusableSource as error:
                LOG.info("Difference source excluded: %s", error)
                reasons[str(error)] += 1
            except (LeaseLost, WorkLimit):
                raise
            except (
                OSError,
                ValueError,
                KeyError,
                TypeError,
                BotoCoreError,
                ClientError,
            ) as error:
                LOG.warning("Difference source could not be checked: %s", error)
                failures.append(error)
        prepared.append(frames)
        exclusions.append(dict(reasons))
    stats = {
        label: {
            "candidates": total,
            "examined": len(sample),
            "prepared": len(frames),
            "rejected": len(sample) - len(frames),
            "rejection_reasons": reasons,
            "sampled": len(sample) < total,
            "index_incomplete": any(
                product["source_metadata"].get("discovery_source") == "index"
                and product["source_metadata"].get("index_complete") is not True
                for product in sample
            ),
        }
        for label, total, sample, frames, reasons in zip(
            ("a", "b"), totals, inventories, prepared, exclusions, strict=True
        )
    }
    if failures:
        raise ValueError(
            "The required source or wavelength calibration could not be verified."
        ) from failures[0]
    if not all(prepared):
        return {
            "kind": "difference",
            "available": False,
            "reason": "No validated exposure pair was found in the sampled observations.",
            "epochs": stats,
            "assets": {},
        }
    quota.stage("processing", {"prepared": sum(map(len, prepared))})
    shape = prepared[0][0]["valid"].shape
    candidates = sorted(
        (
            (int((a["valid"] & b["valid"]).sum()), a, b)
            for a in prepared[0]
            for b in prepared[1]
        ),
        key=lambda item: item[0],
        reverse=True,
    )
    result = None
    chosen = None
    pair_rejections = Counter()
    for overlap, a, b in candidates:
        if overlap < MIN_OVERLAP:
            break
        quota.check()
        try:
            candidate = difference_pair(a, b, shape)
            if candidate["valid"][PAD:-PAD, PAD:-PAD].sum() < MIN_OVERLAP:
                raise UnusableSource(
                    "Too little validated overlap remains in the requested field."
                )
            result = candidate
            chosen = (a, b)
            break
        except UnusableSource as error:
            LOG.info("Difference pair excluded: %s", error)
            pair_rejections[str(error)] += 1
    if result is None or chosen is None:
        return {
            "kind": "difference",
            "available": False,
            "reason": "No validated exposure pair was found in the sampled observations.",
            "epochs": stats,
            "pair_rejections": dict(pair_rejections),
            "assets": {},
        }
    output_wcs, out_shape = make_output_wcs(region)
    channel = {
        "index": channel_index,
        "detector": base["detector"],
        "subchannel": base["subchannel"],
        "center_um": base["center"],
        "bounds_um": [base["low"], base["high"]],
    }
    epochs = {
        label: {
            **stats[label],
            "source": frame["source"],
            "psf_zone": frame["zone"],
            "psf_retained_fraction": frame["psf_retained_fraction"],
        }
        for label, frame in zip(("a", "b"), chosen, strict=True)
    }
    calibration_metadata = {
        release: {
            "channel_key": channels[release]["key"],
            "channel_etag": channels[release]["etag"],
            "spectral_key": cal["key"],
            "spectral_etag": cal["etag"],
            "matching_method": "exact_embedded_wcs_wave_table",
            "source_uuid_independently_verified": False,
        }
        for release, cal in calibrations.items()
    }
    scale, pixels, fraction = product_files(
        result, output_wcs, region, channel, epochs, calibration_metadata, directory
    )
    side = out_shape[0]
    quality = {
        **result["registration"],
        "background_offset_mjy_sr": result["background_offset_mjy_sr"],
        "max_wave_offset_fwhm": result["max_wave_offset_fwhm"],
        "max_bandwidth_offset": result["max_bandwidth_offset"],
        "overlap_pixels": pixels,
        "overlap_fraction": fraction,
    }
    return {
        "kind": "difference",
        "available": True,
        "algorithm": ALGORITHM,
        "width": side,
        "height": side,
        "region": {key: region[key] for key in ("ra", "dec", "size_deg")},
        "parameters": identity,
        "channel": channel,
        "epochs": epochs,
        "calibrations": calibration_metadata,
        "quality": quality,
        "wcs": dict(output_wcs.to_header()),
        "corners": image_corners(output_wcs, out_shape),
        "display_scale_mjy_sr": scale,
        "assets": {
            "difference.fits": "difference.fits",
            "difference.png": "difference.png",
        },
        "warnings": [
            "One independent exposure per epoch; candidates may be sampled.",
            "Bandpasses are similar, not identical; residuals can reflect spectral differences.",
            "Statistical variance assumes independent native pixels and excludes zodiacal-model, calibration, background-fit and cross-exposure systematics.",
            "Exact WCS-WAVE table equality does not independently verify the source calibration UUID.",
        ],
    }
