"""Validate a cutout and produce reusable, aligned scientific arrays."""

from datetime import UTC

import numpy as np
from align import Rejected, align_image, make_output_wcs
from astropy import units as u
from astropy.io import fits
from astropy.time import Time
from astropy.wcs import WCS
from config import COVERAGE_MIN, PIPELINE_VERSION, QUALITY_LIMIT, REGISTRATION_LIMIT
from discover import json_value
from inspect_fits import QUALITY_BAD_MASK
from wavelength import wavelength_at_position, wavelength_maps


def prepare(
    path, region, wavelength, coverage_min=COVERAGE_MIN, bad_mask=QUALITY_BAD_MASK
):
    with fits.open(path, memmap=False) as hdul:
        try:
            image = hdul["IMAGE"]
            flags = hdul["FLAGS"].data
            data = image.data.astype(np.float32)
            data *= u.Unit(image.header["BUNIT"]).to(u.MJy / u.sr)
            if (
                data.ndim != 2
                or not data.size
                or flags.shape != data.shape
                or flags.dtype.kind not in "iu"
            ):
                raise Rejected("Missing or malformed IMAGE/FLAGS data")
            source_wcs = WCS(image.header, naxis=2)
            if not source_wcs.has_celestial:
                raise Rejected("Missing celestial WCS")
            x, y = source_wcs.all_world2pix(region["ra"], region["dec"], 0)
            if not np.isfinite([x, y]).all() or not (
                0 <= x < data.shape[1] and 0 <= y < data.shape[0]
            ):
                raise Rejected("Target is outside the source image")
            timestamp = image.header.get("DATE-OBS", hdul[0].header.get("DATE-OBS"))
            if not timestamp or "T" not in timestamp:
                raise Rejected("Missing exact observation timestamp")
            observed_at = Time(timestamp, scale="utc").to_datetime(timezone=UTC)
            if not region["start"] <= observed_at < region["end"]:
                raise Rejected(
                    "Observation timestamp is outside the configured date range"
                )
            missing = ~np.isfinite(data)
            bad = (flags & bad_mask) != 0
            missing_pct = float(missing.mean() * 100)
            bad_pct = float(bad.mean() * 100)
            if (missing | bad).mean() * 100 > QUALITY_LIMIT:
                raise Rejected(
                    f"Unusable pixels: missing={missing_pct:.1f}%, quality-bad={bad_pct:.1f}%"
                )
            central_wave, central_bandwidth = wavelength_at_position(
                hdul, region["ra"], region["dec"]
            )
            if (
                not np.isfinite([central_wave, central_bandwidth]).all()
                or central_bandwidth <= 0
            ):
                raise Rejected("Invalid spectral WCS at the target")
            if not wavelength["min_um"] <= central_wave <= wavelength["max_um"]:
                raise Rejected(
                    f"Center wavelength {central_wave:.6f} um is outside the configured group"
                )
            waves, bandwidths = wavelength_maps(hdul)
            invalid = (
                missing
                | bad
                | ~np.isfinite(waves)
                | ~np.isfinite(bandwidths)
                | (bandwidths <= 0)
            )
            data[invalid] = np.nan
            waves[invalid] = np.nan
            bandwidths[invalid] = np.nan
            output_wcs, shape = make_output_wcs(region)
            aligned = align_image(data, source_wcs, output_wcs, shape)
            valid = np.isfinite(aligned)
            if valid.mean() < coverage_min:
                raise Rejected(
                    f"Valid coverage {valid.mean():.1%} after masking and reprojection is below {coverage_min:.0%}"
                )
            aligned_wave = align_image(waves, source_wcs, output_wcs, shape)
            aligned_bandwidth = align_image(bandwidths, source_wcs, output_wcs, shape)
            aligned_wave[~valid] = np.nan
            aligned_bandwidth[~valid] = np.nan
            corners = source_wcs.calc_footprint()
            headers = {
                hdu.name: [
                    [card.keyword, json_value(card.value), card.comment]
                    for card in hdu.header.cards
                ]
                for hdu in hdul
            }
        except (KeyError, AttributeError, TypeError, ValueError) as error:
            if isinstance(error, Rejected):
                raise
            raise Rejected(f"Invalid FITS calibration or metadata: {error}") from error
    metadata = {
        "region": {
            key: region[key]
            for key in (
                "id",
                "name",
                "ra",
                "dec",
                "size_deg",
                "pixel_scale_arcsec",
                "order",
            )
        },
        "processing": {
            "pipeline_version": PIPELINE_VERSION,
            "wavelength_group": wavelength["id"],
            "wavelength_order": wavelength["order"],
            "wavelength_limits_um": [wavelength["min_um"], wavelength["max_um"]],
            "quality_limit_pct": QUALITY_LIMIT,
            "quality_bad_mask": bad_mask,
            "common_coverage_min": coverage_min,
            "registration_limit_pixels": REGISTRATION_LIMIT,
        },
        "image": {
            "width": shape[1],
            "height": shape[0],
            "crpix": output_wcs.wcs.crpix.tolist(),
            "crval": output_wcs.wcs.crval.tolist(),
            "cdelt": output_wcs.wcs.cdelt.tolist(),
            "projection": "TAN",
            "origin": "lower",
        },
        "wavelength_um": central_wave,
        "bandwidth_um": central_bandwidth,
        "wavelength_range_um": [
            float(np.nanmin(aligned_wave)),
            float(np.nanmax(aligned_wave)),
        ],
        "ra_range": [float(corners[:, 0].min()), float(corners[:, 0].max())],
        "dec_range": [float(corners[:, 1].min()), float(corners[:, 1].max())],
        "quality": {
            "missing_pct": missing_pct,
            "quality_bad_pct": bad_pct,
            "valid_fraction": float(valid.mean()),
        },
        "warnings": [
            f"Quality-bad pixels masked: {bad_pct:.1f}%.",
            f"Wavelength varies across the field ({np.nanmin(aligned_wave):.6f}–{np.nanmax(aligned_wave):.6f} um); alignment does not establish identical spectral coverage.",
            "Zodiacal-light backgrounds have not been subtracted.",
        ],
        "fits_headers": headers,
    }
    return {
        "image": aligned,
        "wavelength": aligned_wave,
        "bandwidth": aligned_bandwidth,
        "wcs": output_wcs,
        "observed_at": observed_at,
        "metadata": metadata,
    }


def save_aligned(prepared, destination):
    header = prepared["wcs"].to_header()
    header["BUNIT"] = "MJy/sr"
    hdus = [
        fits.PrimaryHDU(),
        fits.ImageHDU(prepared["image"], header=header, name="IMAGE"),
        fits.ImageHDU(
            np.isfinite(prepared["image"]).astype(np.uint8),
            header=prepared["wcs"].to_header(),
            name="VALID",
        ),
        fits.ImageHDU(
            prepared["wavelength"],
            header=prepared["wcs"].to_header(),
            name="WAVELENGTH",
        ),
        fits.ImageHDU(
            prepared["bandwidth"], header=prepared["wcs"].to_header(), name="BANDWIDTH"
        ),
    ]
    hdus[3].header["BUNIT"] = "um"
    hdus[4].header["BUNIT"] = "um"
    hdus[1].header["DATE-OBS"] = prepared["observed_at"].isoformat()
    fits.HDUList(hdus).writeto(destination, overwrite=True)
    return destination
