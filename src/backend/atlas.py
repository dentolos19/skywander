"""Calibrated, wavelength-selected fragments for on-demand regions."""

import json
from datetime import UTC
from functools import lru_cache
from uuid import NAMESPACE_URL, uuid5

import numpy as np
from align import Rejected, make_output_wcs
from astropy import units as u
from astropy.io import fits
from astropy.time import Time
from astropy.wcs import WCS
from config import QUALITY_LIMIT
from inspect_fits import QUALITY_BAD_MASK
from wavelength import wavelength_maps

ATLAS_VERSION = "1"
ARRAYS = ("image", "weight", "observed", "count", "wavelength", "bandwidth")


@lru_cache(maxsize=8)
def _output_grid(ra, dec, size_deg, pixel_scale_arcsec):
    target, shape = make_output_wcs(
        {
            "ra": ra,
            "dec": dec,
            "size_deg": size_deg,
            "pixel_scale_arcsec": pixel_scale_arcsec,
        }
    )
    oy, ox = np.indices(shape, dtype=np.int32)
    ora, odec = target.all_pix2world(ox, oy, 0)
    ora.setflags(write=False)
    odec.setflags(write=False)
    return target, shape, ora, odec


def brightness_scale(images):
    pixels = np.concatenate([image[np.isfinite(image)] for image in images])
    lower, upper = np.percentile(pixels, [1, 99])
    if not np.isfinite([lower, upper]).all() or upper <= lower:
        raise ValueError(
            "Cannot establish a brightness scale from flat or missing data"
        )
    return [float(lower), float(upper)]


def revision_id(*values):
    # "tekong-atlas" is the seed of every stored ID, not a visible name. Changing it would orphan saved regions
    # (decision 0120).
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
            y, x = np.indices(data.shape, dtype=np.int32)
            ra, dec = wcs.all_pix2world(x, y, 0)
            target, shape, ora, odec = _output_grid(
                atlas["ra"],
                atlas["dec"],
                atlas["size_deg"],
                atlas["pixel_scale_arcsec"],
            )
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

    sy, sx = source["coordinates"]
    height, width = valid.shape
    shape = source["shape"]

    # Nearest-neighbor validity and observation mask (matches map_coordinates order=0, grid-constant).
    rx = np.floor(sx + 0.5).astype(np.intp)
    ry = np.floor(sy + 0.5).astype(np.intp)
    in_nearest = (rx >= 0) & (rx < width) & (ry >= 0) & (ry < height)
    rx_c = np.clip(rx, 0, width - 1)
    ry_c = np.clip(ry, 0, height - 1)
    nearest = in_nearest & valid[ry_c, rx_c]
    observed = (in_nearest & selected[ry_c, rx_c]).astype(np.uint8)

    # Single-pass bilinear interpolation for image, variance, wavelength, and bandwidth.
    # Variance of bilinear interpolation is sum(a_i² sigma_i²), not its arithmetic mean.
    left = np.floor(sx).astype(np.intp)
    bottom = np.floor(sy).astype(np.intp)
    dx = sx - left
    dy = sy - bottom
    norm = np.zeros(shape, dtype=np.float64)
    image_num = np.zeros(shape, dtype=np.float64)
    var_num = np.zeros(shape, dtype=np.float64)
    wave_num = np.zeros(shape, dtype=np.float64)
    bw_num = np.zeros(shape, dtype=np.float64)
    data = source["data"]
    variance_src = source["variance"]
    waves = source["waves"]
    widths = source["widths"]
    for ox, oy, coefficient in (
        (0, 0, (1 - dx) * (1 - dy)),
        (1, 0, dx * (1 - dy)),
        (0, 1, (1 - dx) * dy),
        (1, 1, dx * dy),
    ):
        xx, yy = left + ox, bottom + oy
        inside = (xx >= 0) & (xx < width) & (yy >= 0) & (yy < height)
        xx = np.clip(xx, 0, width - 1)
        yy = np.clip(yy, 0, height - 1)
        usable = inside & valid[yy, xx]
        weight = np.where(usable, coefficient, 0.0)
        norm += weight
        image_num += weight * np.where(usable, data[yy, xx], 0.0)
        var_num += (weight**2) * np.where(usable, variance_src[yy, xx], 0.0)
        wave_num += weight * np.where(usable, waves[yy, xx], 0.0)
        bw_num += weight * np.where(usable, widths[yy, xx], 0.0)
    mask = nearest & (norm > 0)
    image = np.divide(
        image_num,
        norm,
        out=np.full(shape, np.nan, dtype=np.float32),
        where=mask,
        casting="unsafe",
    )
    variance = np.divide(
        var_num,
        norm**2,
        out=np.full(shape, np.nan),
        where=mask,
    )
    usable = np.isfinite(image) & np.isfinite(variance) & (variance > 0)
    if not usable.any():
        raise Rejected("No valid wavelength-selected pixels on the atlas grid")
    wavelength_out = np.divide(
        wave_num,
        norm,
        out=np.full(shape, np.nan, dtype=np.float32),
        where=usable,
        casting="unsafe",
    )
    bandwidth_out = np.divide(
        bw_num,
        norm,
        out=np.full(shape, np.nan, dtype=np.float32),
        where=usable,
        casting="unsafe",
    )
    return {
        "image": np.where(usable, image, np.nan),
        "weight": np.divide(1, variance, out=np.zeros(shape), where=usable).astype(
            np.float32
        ),
        "observed": observed,
        "count": usable.astype(np.uint16),
        "wavelength": wavelength_out,
        "bandwidth": bandwidth_out,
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
