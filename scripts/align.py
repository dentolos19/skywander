"""A stable celestial grid and measured registration acceptance."""

import numpy as np
from astropy.wcs import WCS
from config import COVERAGE_MIN, REGISTRATION_LIMIT
from reproject import reproject_interp
from skimage.registration import phase_cross_correlation


class Rejected(ValueError):
    """An observation is unsuitable, rather than temporarily unavailable."""


def make_output_wcs(region):
    scale = region["pixel_scale_arcsec"] / 3600
    side = round(region["size_deg"] / scale)
    wcs = WCS(naxis=2)
    wcs.wcs.crpix = [(side + 1) / 2, (side + 1) / 2]
    wcs.wcs.crval = [region["ra"], region["dec"]]
    wcs.wcs.cdelt = [-scale, scale]
    wcs.wcs.ctype = ["RA---TAN", "DEC--TAN"]
    return wcs, (side, side)


def align_image(data, source_wcs, output_wcs, shape):
    valid = np.isfinite(data)
    aligned, footprint = reproject_interp(
        (np.where(valid, data, 0), source_wcs), output_wcs, shape_out=shape
    )
    weights, _ = reproject_interp(
        (valid.astype(float), source_wcs), output_wcs, shape_out=shape
    )
    mask, _ = reproject_interp(
        (valid.astype(float), source_wcs),
        output_wcs,
        shape_out=shape,
        order="nearest-neighbor",
    )
    # Normalize good neighbors without expanding holes or filling masked source pixels.
    usable = (footprint > 0) & (mask > 0.5) & (weights > 0)
    np.divide(aligned, weights, out=aligned, where=usable)
    aligned[~usable] = np.nan
    return aligned.astype(np.float32)


def registration_offset(reference, image, coverage_min=COVERAGE_MIN):
    valid = np.isfinite(reference) & np.isfinite(image)
    if valid.mean() < coverage_min:
        raise Rejected(f"Less than {coverage_min:.0%} common valid coverage")
    images = []
    for data in (reference, image):
        values = data[valid]
        if not np.isfinite(values.std()) or values.std() <= 0:
            raise Rejected("Registration is unmeasurable in a flat image")
        # Both images use the same mask; retain stars and subtract only the background.
        images.append(np.where(valid, data - np.median(values), 0))
    shift, error, _ = phase_cross_correlation(
        *images, upsample_factor=20, normalization=None
    )
    offset = float(np.linalg.norm(shift))
    if not np.isfinite(offset) or not np.isfinite(error):
        raise Rejected("Registration could not be measured")
    if offset > REGISTRATION_LIMIT:
        raise Rejected(
            f"Residual registration {offset:.2f} pixels exceeds {REGISTRATION_LIMIT}"
        )
    return {"pixels": offset, "shift": shift.tolist()}


def shift_image(data: np.ndarray, wcs: WCS, shift: list[float]) -> np.ndarray:
    if not any(shift):
        return data
    source = wcs.deepcopy()
    source.wcs.crpix -= np.asarray(shift)[::-1]
    return align_image(data, source, wcs, data.shape)
