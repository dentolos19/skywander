"""
wavelength.py — extract wavelength at a sky position from SPHEREx WCS-WAVE.

WCS-WAVE is a structured FITS table with one record containing:
  X: (9,) pixel x positions of control points
  Y: (9,) pixel y positions of control points
  VALUES: (9, 9, 2) wavelength and bandwidth at each control point (um)

Wavelength at an arbitrary pixel is obtained by bilinear interpolation.
"""
from __future__ import annotations

import logging
import numpy as np
from astropy.io import fits
from astropy.wcs import WCS
from scipy.interpolate import RegularGridInterpolator

logger = logging.getLogger("wavelength")

WAVELENGTH_MISMATCH_WARN_UM = 0.005  # warn if frames differ by more than half a band


def wavelength_at_position(fits_path: str, ra: float, dec: float) -> tuple[float, float]:
    """
    Return (wavelength_um, bandwidth_um) at sky position (ra, dec)
    by reading the WCS-WAVE control-point table and interpolating.

    WCS-WAVE control points are in full-frame detector pixel coordinates (1-2040).
    When the FITS file is a spatial cutout, the IMAGE WCS returns cutout-local
    pixel coordinates.  The fix: if CRPIX1FF/CRPIX2FF are present in the IMAGE
    header (embedded by fetch_fits at download time), use them to compute the
    full-frame pixel offset and shift the lookup coordinates accordingly.

    Raises ValueError if WCS-WAVE is missing or malformed.
    """
    with fits.open(fits_path) as hdul:
        try:
            rec = hdul["WCS-WAVE"].data[0]
        except (KeyError, IndexError) as e:
            raise ValueError(f"WCS-WAVE not found or empty in {fits_path}: {e}")

        xs = rec["X"].astype(float)   # (9,) control point x pixels — full-frame
        ys = rec["Y"].astype(float)   # (9,) control point y pixels — full-frame
        vals = rec["VALUES"]          # (9, 9, 2): wavelength and bandwidth grids

        wav_grid = vals[:, :, 0].astype(float)
        bw_grid  = vals[:, :, 1].astype(float)

        img_hdr = hdul["IMAGE"].header
        img_wcs = WCS(img_hdr, naxis=2)
        px, py = img_wcs.all_world2pix(ra, dec, 0)

        # If FFRAME_X/Y are present the file is a patched cutout; apply the
        # full-frame pixel offset so WCS-WAVE lookup uses detector coordinates.
        # full_px = cutout_px + (CRPIX_full - CRPIX_cutout) — valid because both
        # WCS share the same CD matrix and CRVAL; the difference is purely a shift.
        if "FFRAME_X" in img_hdr and "FFRAME_Y" in img_hdr:
            offset_x = float(img_hdr["FFRAME_X"]) - float(img_hdr["CRPIX1"])
            offset_y = float(img_hdr["FFRAME_Y"]) - float(img_hdr["CRPIX2"])
            px = px + offset_x
            py = py + offset_y
        elif img_hdr.get("NAXIS1", 2040) < 2040:
            # Cutout detected but FFRAME_X/Y missing — cached before the fix.
            # Wavelength will be wrong (uses cutout-local pixel coords).
            # Delete the cached cutout and re-run to regenerate with the patch.
            logger.warning(
                f"Cutout {fits_path!r} has no FFRAME_X/FFRAME_Y headers — "
                "wavelength will be incorrect. Delete the cache file and re-run."
            )

    interp_wav = RegularGridInterpolator(
        (ys, xs), wav_grid, method="linear", bounds_error=False, fill_value=None
    )
    interp_bw = RegularGridInterpolator(
        (ys, xs), bw_grid, method="linear", bounds_error=False, fill_value=None
    )

    wav = float(interp_wav([[float(py), float(px)]])[0])
    bw  = float(interp_bw([[float(py), float(px)]])[0])
    return wav, bw


def check_wavelength_compatibility(
    fits_paths: dict[str, str],
    ra: float,
    dec: float,
) -> dict[str, dict]:
    """
    Extract wavelength at (ra, dec) for each frame and check compatibility.

    Returns:
        {
            "2025": {"wavelength_um": float, "bandwidth_um": float},
            "2026": {...},
            "compatible": bool,
            "max_separation_um": float,
        }
    """
    results = {}
    for label, path in fits_paths.items():
        try:
            wav, bw = wavelength_at_position(path, ra, dec)
            results[label] = {"wavelength_um": wav, "bandwidth_um": bw}
        except Exception as e:
            logger.warning(f"Wavelength extraction failed for {label}: {e}")
            results[label] = {"wavelength_um": None, "bandwidth_um": None}

    wavs = [v["wavelength_um"] for v in results.values() if v["wavelength_um"] is not None]
    max_sep = max(wavs) - min(wavs) if len(wavs) > 1 else 0.0
    compatible = max_sep < WAVELENGTH_MISMATCH_WARN_UM

    results["compatible"] = compatible
    results["max_separation_um"] = max_sep
    return results
