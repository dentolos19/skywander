"""Calibrated, wavelength-selected fragments for on-demand regions."""

import json
from datetime import UTC
from uuid import NAMESPACE_URL, uuid5

import numpy as np
from align import Rejected, make_output_wcs
from astropy import units as u
from astropy.io import fits
from astropy.time import Time
from astropy.wcs import WCS
from config import QUALITY_LIMIT
from inspect_fits import QUALITY_BAD_MASK
from scipy.ndimage import map_coordinates
from wavelength import wavelength_maps

ATLAS_VERSION = "1"
ARRAYS = ("image", "weight", "observed", "count", "wavelength", "bandwidth")


def brightness_scale(images):
    pixels = np.concatenate([image[np.isfinite(image)] for image in images])
    lower, upper = np.percentile(pixels, [1, 99])
    if not np.isfinite([lower, upper]).all() or upper <= lower:
        raise ValueError(
            "Cannot establish a brightness scale from flat or missing data"
        )
    return [float(lower), float(upper)]


def revision_id(*values):
    return str(
        uuid5(
            NAMESPACE_URL,
            json.dumps(["tekong-atlas", ATLAS_VERSION, *values], sort_keys=True),
        )
    )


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
        "flags": flags,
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


def fragment(source, wavelength, quality_limit=QUALITY_LIMIT):
    selected = (
        source["inside"]
        & source["spectral"]
        & (source["waves"] >= wavelength["min_um"])
        & (source["waves"] <= wavelength["max_um"])
    )
    if not selected.any():
        raise Rejected("No pixels in this wavelength group inside the atlas")
    bad_fraction = float(source["bad"][selected].mean())
    if bad_fraction * 100 > quality_limit:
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
