"""Full-band per-exposure frames for source detection, on the requested region's grid."""

from pathlib import Path
from typing import Any

import numpy as np
from align import Rejected
from astropy.io import fits
from atlas import fragment, prepare_source, revision_id
from cache import fetch_cached_fits
from config import FLAG_OUTLIER_BIT, FLAG_OVERFLOW_BIT
from inspect_fits import fetch_fits
from scipy.ndimage import map_coordinates
from source_detection import FrameData

# Every calibrated wavelength of the exposure. The per-pixel quality mask is the snapshot one;
# the source-level 10% gate is not applied because masked pixels simply stay invalid here.
DETECTION_GROUP = {"id": "detection", "min_um": 0.0, "max_um": float("inf")}


def prepare_frame(
    product: dict[str, Any],
    region: dict[str, Any],
    version: str,
    directory: Path,
    cache: Path,
) -> FrameData:
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / "detection-source.fits"
    fetch_cached_fits(product, path, {**region, "detection": True}, cache, fetch_fits)
    source = prepare_source(path, region)
    if source["observed_at"].date() != product["observed_at"].date():
        raise Rejected("SIA and FITS observation days disagree")
    arrays = detection_arrays(source)
    waves = arrays["wavelength"][np.isfinite(arrays["wavelength"])]
    return FrameData(
        id=revision_id(version, product["source_id"], product["processing_version"]),
        observed_at=source["observed_at"],
        image=arrays["image"],
        wcs=source["target"],
        wavelength=arrays["wavelength"],
        wavelength_range_um=(float(waves.min()), float(waves.max()))
        if waves.size
        else None,
        bandwidth=arrays["bandwidth"],
        retained_flags=arrays["flagged"].astype(bool),
        header_cards=source["headers"]["IMAGE"],
        known_checked=False,
    )


def detection_arrays(source: dict[str, Any]) -> dict[str, np.ndarray]:
    arrays = fragment(source, DETECTION_GROUP, quality_limit=100.0)
    bits = (1 << FLAG_OVERFLOW_BIT) | (1 << FLAG_OUTLIER_BIT)
    flagged = map_coordinates(
        ((source["flags"].astype(np.int64) & bits) != 0).astype(np.float32),
        source["coordinates"],
        order=0,
        mode="grid-constant",
        cval=0,
    )
    # Masked in the image; kept so a detection beside such a pixel can be warned about.
    arrays["flagged"] = (flagged > 0.5).astype(np.uint8)
    return arrays


def read_frame(path, identity, observed_at, wcs) -> FrameData:
    with fits.open(path, memmap=False) as hdul:
        return FrameData(
            id=identity,
            observed_at=observed_at,
            image=hdul["IMAGE"].data.astype(np.float32),
            wcs=wcs,
            wavelength=hdul["WAVELENGTH"].data.astype(np.float32),
            bandwidth=hdul["BANDWIDTH"].data.astype(np.float32),
            retained_flags=hdul["FLAGGED"].data.astype(bool),
            known_checked=False,
        )
