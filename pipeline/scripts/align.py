"""
align.py — reproject two SPHEREx frames onto a common WCS grid.

Uses WCS reprojection which handles rotation, shift, and distortion between
exposures. After reprojection both arrays share the same pixel grid, so
stationary sources line up and anything that moved between dates stands out.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

import numpy as np
from astropy.io import fits
from astropy.wcs import WCS

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from logger import get_logger

logger = get_logger("align")

try:
    from reproject import reproject_interp
except ImportError:
    raise ImportError("reproject not installed — run: pip install reproject")

# Maximum acceptable residual misalignment after WCS reprojection.
# Above this we warn but don't abort — the visual comparison is still useful.
REGISTRATION_WARN_ARCSEC = 6.2  # one SPHEREx pixel


def make_output_wcs(ra: float, dec: float, size_deg: float, pixel_scale_deg: float) -> tuple[WCS, int]:
    """Return a simple TAN WCS centred on (ra, dec) and the grid side length in pixels."""
    n = int(round(size_deg / pixel_scale_deg))
    wcs = WCS(naxis=2)
    wcs.wcs.crpix = [n / 2.0, n / 2.0]
    wcs.wcs.crval = [ra, dec]
    wcs.wcs.cdelt = [-pixel_scale_deg, pixel_scale_deg]  # RA axis flipped
    wcs.wcs.ctype = ["RA---TAN", "DEC--TAN"]
    return wcs, n


def _residual_offset_arcsec(a: np.ndarray, b: np.ndarray, pixel_scale_arcsec: float) -> float:
    """
    Estimate residual misalignment between two already-reprojected arrays.
    Uses numpy FFT phase correlation on sigma-clipped, mean-subtracted arrays.
    Returns offset magnitude in arcsec, or 0.0 on failure.
    """
    try:
        from astropy.stats import sigma_clip
        # Sigma-clip each array to suppress bright stars/outliers before correlation
        a_f = np.where(np.isfinite(a), a, np.nanmedian(a)).astype(np.float64)
        b_f = np.where(np.isfinite(b), b, np.nanmedian(b)).astype(np.float64)
        a_f = np.ma.filled(sigma_clip(a_f, sigma=3), fill_value=float(np.nanmedian(a_f)))
        b_f = np.ma.filled(sigma_clip(b_f, sigma=3), fill_value=float(np.nanmedian(b_f)))
        # Mean-subtract so flat background doesn't dominate
        a_f -= a_f.mean()
        b_f -= b_f.mean()
        # Phase cross-correlation via FFT
        fa = np.fft.fft2(a_f)
        fb = np.fft.fft2(b_f)
        cross = fa * np.conj(fb)
        denom = np.abs(cross) + 1e-10
        phase = np.fft.ifft2(cross / denom).real
        peak = np.unravel_index(np.argmax(phase), phase.shape)
        # Wrap shift to [-n/2, n/2]
        sy = peak[0] if peak[0] < a_f.shape[0] // 2 else peak[0] - a_f.shape[0]
        sx = peak[1] if peak[1] < a_f.shape[1] // 2 else peak[1] - a_f.shape[1]
        return float(np.sqrt(sy**2 + sx**2)) * pixel_scale_arcsec
    except Exception as e:
        logger.warning(f"Cross-correlation failed: {e}")
        return 0.0


def align_frames(
    fits_paths: dict[str, str],
    ra: float,
    dec: float,
    size_deg: float = 0.3,
    pixel_scale_arcsec: float = 6.2,
) -> dict:
    """
    Reproject all frames onto a common WCS grid centred on (ra, dec).

    Args:
        fits_paths: {"2025": path_to_fits, "2026": path_to_fits}
        ra, dec: target sky position in degrees
        size_deg: output cutout side length in degrees
        pixel_scale_arcsec: output pixel scale (SPHEREx native ~6.2 arcsec)

    Returns:
        {
            "arrays": {"2025": ndarray, "2026": ndarray},  # aligned, NaN-masked
            "wcs": output WCS,
            "shape": (n, n),
            "registration_offset_arcsec": float or None,
        }
    """
    pixel_scale_deg = pixel_scale_arcsec / 3600.0
    out_wcs, n = make_output_wcs(ra, dec, size_deg, pixel_scale_deg)
    out_shape = (n, n)
    logger.info(f"Output grid: {n}×{n} pixels at {pixel_scale_arcsec:.1f} arcsec/px "
                f"({size_deg:.2f}°×{size_deg:.2f}°)")

    arrays: dict[str, np.ndarray] = {}
    for label, path in fits_paths.items():
        logger.info(f"Reprojecting {label} …")
        with fits.open(path) as hdul:
            hdu = hdul["IMAGE"]
            data = hdu.data.astype(np.float32)
            in_wcs = WCS(hdu.header, naxis=2)

        reprojected, footprint = reproject_interp(
            (data, in_wcs),
            out_wcs,
            shape_out=out_shape,
        )
        reprojected = reprojected.astype(np.float32)
        reprojected[footprint == 0] = np.nan  # pixels outside source frame

        valid_pct = 100.0 * np.isfinite(reprojected).sum() / reprojected.size
        logger.info(f"  {label}: valid={valid_pct:.1f}%  shape={reprojected.shape}")
        arrays[label] = reprojected

    # Measure residual offset after reprojection
    registration_offset_arcsec: float | None = None
    keys = list(arrays.keys())
    if len(keys) == 2:
        offset = _residual_offset_arcsec(arrays[keys[0]], arrays[keys[1]], pixel_scale_arcsec)
        registration_offset_arcsec = offset
        if offset > REGISTRATION_WARN_ARCSEC:
            logger.warning(
                f"Residual registration offset {offset:.1f} arcsec > "
                f"{REGISTRATION_WARN_ARCSEC:.1f} arcsec (1 pixel) — WCS may be imprecise"
            )
        else:
            logger.info(f"Registration offset: {offset:.2f} arcsec (within 1 pixel)")

    return {
        "arrays": arrays,
        "wcs": out_wcs,
        "shape": out_shape,
        "registration_offset_arcsec": registration_offset_arcsec,
    }
