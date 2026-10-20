"""Calibrated, wavelength-selected fragments and completed UTC-week comparisons."""

import hashlib
import json
from datetime import UTC, timedelta
from itertools import chain
from uuid import NAMESPACE_URL, uuid5

import numpy as np
from align import Rejected, make_output_wcs, registration_offset
from astropy import units as u
from astropy.io import fits
from astropy.time import Time
from astropy.wcs import WCS
from config import COVERAGE_MIN, QUALITY_LIMIT
from inspect_fits import QUALITY_BAD_MASK
from scipy.ndimage import map_coordinates
from wavelength import wavelength_maps

ATLAS_VERSION = "1"
ARRAYS = ("image", "weight", "observed", "count", "wavelength", "bandwidth")


def week_start(timestamp):
    timestamp = timestamp.astimezone(UTC)
    return timestamp.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(
        days=timestamp.weekday()
    )


def revision_id(*values):
    return str(
        uuid5(
            NAMESPACE_URL,
            json.dumps(["tekong-atlas", ATLAS_VERSION, *values], sort_keys=True),
        )
    )


def atlas_version(atlas):
    keys = ("id", "ra", "dec", "size_deg", "pixel_scale_arcsec", "collection")
    return hashlib.sha256(
        json.dumps(
            [ATLAS_VERSION, {k: atlas[k] for k in keys}, atlas["wavelengths"]],
            sort_keys=True,
        ).encode()
    ).hexdigest()[:24]


def prepare_source(path, atlas):
    with fits.open(path, memmap=False) as hdul:
        try:
            hdu = hdul["IMAGE"]
            unit = u.Unit(hdu.header["BUNIT"]).to(u.MJy / u.sr)
            data = hdu.data.astype(np.float32) * unit
            flags = hdul["FLAGS"].data
            variance_unit = u.Unit(hdul["VARIANCE"].header["BUNIT"]).to(
                (u.MJy / u.sr) ** 2
            )
            variance = hdul["VARIANCE"].data.astype(np.float32) * variance_unit
            if (
                data.ndim != 2
                or flags.shape != data.shape
                or variance.shape != data.shape
                or flags.dtype.kind not in "iu"
            ):
                raise Rejected("Malformed IMAGE, VARIANCE, or FLAGS")
            wcs = WCS(hdu.header, naxis=2)
            if not wcs.has_celestial:
                raise Rejected("Missing celestial WCS")
            timestamp = hdu.header.get("DATE-OBS", hdul[0].header.get("DATE-OBS"))
            if not timestamp or "T" not in timestamp:
                raise Rejected("Missing exact observation timestamp")
            observed_at = Time(timestamp, scale="utc").to_datetime(timezone=UTC)
            if not atlas["start"] <= observed_at < atlas["end"]:
                raise Rejected("Observation timestamp outside configured dates")
            waves, widths = wavelength_maps(hdul)
            y, x = np.indices(data.shape)
            ra, dec = wcs.all_pix2world(x, y, 0)
            target, shape = make_output_wcs(atlas)
            tx, ty = target.all_world2pix(ra, dec, 0)
            inside = (
                (tx >= -0.5)
                & (tx < shape[1] - 0.5)
                & (ty >= -0.5)
                & (ty < shape[0] - 0.5)
            )
            spectral = np.isfinite(waves) & np.isfinite(widths) & (widths > 0)
            bad = (
                ~np.isfinite(data)
                | ~np.isfinite(variance)
                | (variance <= 0)
                | ((flags & QUALITY_BAD_MASK) != 0)
            )
            headers = {
                h.name: [[c.keyword, c.value, c.comment] for c in h.header.cards]
                for h in hdul
            }
            oy, ox = np.indices(shape)
            ora, odec = target.all_pix2world(ox, oy, 0)
            sx, sy = wcs.all_world2pix(ora, odec, 0, quiet=True)
            sx = np.where(np.isfinite(sx) & (np.abs(sx) < 1e6), sx, -2)
            sy = np.where(np.isfinite(sy) & (np.abs(sy) < 1e6), sy, -2)
        except (KeyError, AttributeError, TypeError, ValueError) as error:
            raise Rejected(f"Invalid source calibration: {error}") from error
    return {
        "data": data,
        "variance": variance,
        "waves": waves,
        "widths": widths,
        "inside": inside,
        "spectral": spectral,
        "bad": bad,
        "wcs": wcs,
        "target": target,
        "shape": shape,
        "observed_at": observed_at,
        "headers": headers,
        "coordinates": [sy, sx],
    }


def fragment(source, wavelength):
    selected = (
        source["inside"]
        & source["spectral"]
        & (source["waves"] >= wavelength["min_um"])
        & (source["waves"] <= wavelength["max_um"])
    )
    if not selected.any():
        raise Rejected("No pixels in this wavelength group inside the atlas")
    bad_fraction = float(source["bad"][selected].mean())
    if bad_fraction * 100 > QUALITY_LIMIT:
        raise Rejected(f"Unusable wavelength-selected pixels: {bad_fraction:.1%}")
    valid = selected & ~source["bad"]

    coordinates = source["coordinates"]

    def sample(values, order=1):
        return map_coordinates(
            values, coordinates, order=order, mode="grid-constant", cval=0
        )

    norm = sample(valid.astype(np.float32))
    nearest = sample(valid.astype(np.float32), order=0) > 0.5

    def align(values):
        numerator = sample(np.where(valid, values, 0))
        return np.divide(
            numerator,
            norm,
            out=np.full(source["shape"], np.nan, dtype=np.float32),
            where=nearest & (norm > 0),
        )

    image = align(source["data"])
    sy, sx = coordinates
    # Variance of bilinear interpolation is sum(a_i² sigma_i²), not its arithmetic mean.
    left, bottom = np.floor(sx).astype(int), np.floor(sy).astype(int)
    dx, dy = sx - left, sy - bottom
    numerator, norm = np.zeros(source["shape"]), np.zeros(source["shape"])
    for ox, oy, coefficient in (
        (0, 0, (1 - dx) * (1 - dy)),
        (1, 0, dx * (1 - dy)),
        (0, 1, (1 - dx) * dy),
        (1, 1, dx * dy),
    ):
        xx, yy = left + ox, bottom + oy
        inside = (xx >= 0) & (xx < valid.shape[1]) & (yy >= 0) & (yy < valid.shape[0])
        xx, yy = np.clip(xx, 0, valid.shape[1] - 1), np.clip(yy, 0, valid.shape[0] - 1)
        usable = inside & valid[yy, xx]
        norm += np.where(usable, coefficient, 0)
        numerator += np.where(usable, coefficient**2 * source["variance"][yy, xx], 0)
    variance = np.divide(
        numerator,
        norm**2,
        out=np.full(source["shape"], np.nan),
        where=(norm > 0) & nearest,
    )
    usable = np.isfinite(image) & np.isfinite(variance) & (variance > 0)
    if not usable.any():
        raise Rejected("No valid wavelength-selected pixels on the atlas grid")
    return {
        "image": np.where(usable, image, np.nan),
        "weight": np.divide(
            1, variance, out=np.zeros(source["shape"]), where=usable
        ).astype(np.float32),
        "observed": (sample(selected.astype(np.float32), order=0) > 0.5).astype(
            np.uint8
        ),
        "count": usable.astype(np.uint16),
        "wavelength": np.where(usable, align(source["waves"]), np.nan),
        "bandwidth": np.where(usable, align(source["widths"]), np.nan),
    }


def mosaic(fragments):
    fragments = iter(fragments)
    first = next(fragments, None)
    if first is None:
        raise Rejected("No accepted inputs for this week")
    shape = first["image"].shape
    result = {k: np.zeros(shape, dtype=np.float64) for k in ARRAYS}
    for part in chain([first], fragments):
        weight = part["weight"]
        for key in ("image", "wavelength", "bandwidth"):
            result[key] += np.where(weight > 0, np.nan_to_num(part[key]) * weight, 0)
        result["weight"] += weight
        result["observed"] = np.maximum(result["observed"], part["observed"])
        result["count"] += part["count"]
    for key in ("image", "wavelength", "bandwidth"):
        result[key] = np.divide(
            result[key],
            result["weight"],
            out=np.full(shape, np.nan),
            where=result["weight"] > 0,
        ).astype(np.float32)
    result["weight"] = result["weight"].astype(np.float32)
    result["observed"] = result["observed"].astype(np.uint8)
    result["count"] = result["count"].astype(np.uint32)
    return result


def compare(a, b, patch_size=256):
    joint = a["observed"].astype(bool) & b["observed"].astype(bool)
    valid = np.isfinite(a["image"]) & np.isfinite(b["image"]) & joint
    shared = np.zeros(joint.shape, dtype=bool)
    accepted, rejected = [], []
    for y in range(0, joint.shape[0], patch_size):
        for x in range(0, joint.shape[1], patch_size):
            section = np.s_[y : y + patch_size, x : x + patch_size]
            observed = joint[section]
            if not observed.any():
                continue
            mask = valid[section]
            quality = float(mask.sum() / observed.sum())
            try:
                if quality < COVERAGE_MIN or mask.sum() < 64:
                    raise Rejected("Insufficient jointly valid pixels")
                # Registration uses the same observed support, without treating unobserved atlas as bad quality.
                arrays = []
                for part in (a, b):
                    values = part["image"][section]
                    if np.std(values[mask]) <= 1e-8:
                        raise Rejected("Registration unmeasurable in a flat patch")
                    arrays.append(np.where(mask, values - np.median(values[mask]), 0))
                offset = registration_offset(*arrays)
                shared[section] = mask
                accepted.append(
                    {
                        "x": x,
                        "y": y,
                        "width": observed.shape[1],
                        "height": observed.shape[0],
                        "valid_fraction": quality,
                        **offset,
                    }
                )
            except Rejected as error:
                rejected.append({"x": x, "y": y, "reason": str(error)})
    if not shared.any():
        raise Rejected("No measurable, registered shared patches")
    return shared, {
        "accepted": accepted,
        "rejected": rejected,
        "native_pixel_limit": 0.5,
    }


def write_arrays(path, arrays, wcs):
    header = wcs.to_header()
    hdus = [fits.PrimaryHDU()]
    for key in arrays:
        hdu = fits.CompImageHDU(
            arrays[key],
            header=header,
            name=key.upper(),
            compression_type="GZIP_2",
            quantize_level=0,
        )
        if key == "image":
            hdu.header["BUNIT"] = "MJy/sr"
        if key in ("wavelength", "bandwidth"):
            hdu.header["BUNIT"] = "um"
        if key == "observed_at":
            hdu.header["BUNIT"] = "s"
            hdu.header["TIMESYS"] = "UTC"
            hdu.header["MJDREF"] = 40587.0
        hdus.append(hdu)
    hdus.append(
        fits.CompImageHDU(
            np.isfinite(arrays["image"]).astype(np.uint8),
            header=header,
            name="VALID",
            compression_type="GZIP_2",
        )
    )
    fits.HDUList(hdus).writeto(path, overwrite=True, checksum=True)


def read_arrays(path):
    with fits.open(path, memmap=False) as hdul:
        return {key: hdul[key.upper()].data.copy() for key in ARRAYS}
