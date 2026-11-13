"""Stage A: extract point sources and their uncertainties from one aligned frame."""

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

import numpy as np
from astropy.wcs import WCS
from config import (
    DETECTION_BACKGROUND_BOX,
    DETECTION_BRIGHT_STAR_SNR,
    DETECTION_MIN_SIGMA_PIXELS,
    DETECTION_SATURATED_SIGMA_FACTOR,
    DETECTION_SNR_PEAK,
    DETECTION_SNR_REGION,
    DETECTION_VALID_APERTURE_MIN,
)
from scipy import ndimage
from scipy.interpolate import RegularGridInterpolator
from skimage.feature import peak_local_max

MAD_TO_SIGMA = 1.4826
FWHM_PER_SIGMA = 2.355
DEFAULT_FWHM_PIXELS = 1.2
MIN_FWHM_PIXELS = 0.8
STAMP_RADIUS = 4
APERTURE_RADIUS = 2
ISOLATION_PIXELS = 6


@dataclass
class FrameData:
    """One published frame on the region's output grid, with the stored evidence needed for detection."""

    id: str
    observed_at: datetime
    image: np.ndarray
    wcs: WCS
    shift: tuple[float, float] = (
        0.0,
        0.0,
    )  # (dy, dx), as stored in registration_shift_pixels
    wavelength: np.ndarray | None = None
    wavelength_range_um: tuple[float, float] | None = None
    bandwidth: np.ndarray | None = None
    retained_flags: np.ndarray | None = None  # True where OVERFLOW or OUTLIER was set
    known_objects: list[dict[str, Any]] = field(default_factory=list)
    header_cards: list[list[Any]] = field(default_factory=list)
    # False until a known-object lookup has answered for this exposure.
    known_checked: bool = True


@dataclass
class Detection:
    frame: int
    x: float  # output-grid pixel, lower-left origin, before registration shift
    y: float
    snr: float
    peak: float
    flux: float
    compactness: float
    flag_fraction: float
    edge_distance: float
    valid_fraction: float
    wavelength_um: float
    bandwidth_um: float
    sigma_pixels: float
    # Filled by Stage B once positions are on the tangent plane.
    ra: float = np.nan
    dec: float = np.nan
    east: float = np.nan  # arcsec offsets from the region center
    north: float = np.nan
    sigma_arcsec: float = np.nan


@dataclass
class FrameResult:
    detections: list[Detection]
    fwhm_pixels: float
    psf_stamp: np.ndarray | None
    background: np.ndarray
    noise: np.ndarray
    snr_map: np.ndarray


def _clipped_stats(values: np.ndarray) -> tuple[float, float]:
    for _ in range(3):
        median = float(np.median(values))
        sigma = MAD_TO_SIGMA * float(np.median(np.abs(values - median)))
        if sigma <= 0:
            return median, 0.0
        keep = np.abs(values - median) < 3 * sigma
        if keep.all() or keep.sum() < 10:
            break
        values = values[keep]
    median = float(np.median(values))
    return median, MAD_TO_SIGMA * float(np.median(np.abs(values - median)))


def background_noise(
    image: np.ndarray, box: int = DETECTION_BACKGROUND_BOX
) -> tuple[np.ndarray, np.ndarray]:
    """Local background and noise on a coarse grid, ignoring invalid pixels.

    SPHEREx frames keep their zodiacal gradient, so a single global level would be wrong.
    """
    valid = np.isfinite(image)
    rows = max(1, int(np.ceil(image.shape[0] / box)))
    cols = max(1, int(np.ceil(image.shape[1] / box)))
    level = np.full((rows, cols), np.nan)
    scatter = np.full((rows, cols), np.nan)
    for row in range(rows):
        for col in range(cols):
            window = (
                slice(row * box, (row + 1) * box),
                slice(col * box, (col + 1) * box),
            )
            values = image[window][valid[window]]
            if values.size >= 20:
                level[row, col], scatter[row, col] = _clipped_stats(values)
    if not np.isfinite(level).any():
        return np.full(image.shape, np.nan), np.full(image.shape, np.nan)
    # Fill cells without enough valid pixels from their nearest neighbour.
    for grid in (level, scatter):
        missing = ~np.isfinite(grid)
        if missing.any():
            nearest = ndimage.distance_transform_edt(
                missing, return_distances=False, return_indices=True
            )
            grid[:] = grid[tuple(nearest)]
    centers_y = (np.arange(rows) + 0.5) * box - 0.5
    centers_x = (np.arange(cols) + 0.5) * box - 0.5
    ys = np.clip(np.arange(image.shape[0]), centers_y[0], centers_y[-1])
    xs = np.clip(np.arange(image.shape[1]), centers_x[0], centers_x[-1])
    mesh = np.stack(np.meshgrid(ys, xs, indexing="ij"), axis=-1)
    outputs = []
    for grid in (level, scatter):
        if rows == 1 or cols == 1:
            outputs.append(np.full(image.shape, float(grid.mean())))
            continue
        interpolator = RegularGridInterpolator(
            (centers_y, centers_x), grid, bounds_error=False, fill_value=None
        )
        outputs.append(interpolator(mesh).astype(np.float32))
    return outputs[0], np.maximum(outputs[1], 1e-12)


def _window(
    array: np.ndarray, x: int, y: int, radius: int
) -> tuple[np.ndarray, int, int]:
    y0, y1 = max(0, y - radius), min(array.shape[0], y + radius + 1)
    x0, x1 = max(0, x - radius), min(array.shape[1], x + radius + 1)
    return array[y0:y1, x0:x1], x0, y0


def _centroid(
    subtracted: np.ndarray, valid: np.ndarray, x: int, y: int
) -> tuple[float, float, float, float]:
    cutout, x0, y0 = _window(subtracted, x, y, APERTURE_RADIUS)
    mask, *_ = _window(valid, x, y, APERTURE_RADIUS)
    weights = np.where(mask, np.clip(cutout, 0, None), 0.0)
    total = float(weights.sum())
    yy, xx = np.indices(weights.shape)
    if total <= 0:
        return float(x), float(y), 0.0, 0.0
    cx = float((weights * xx).sum() / total) + x0
    cy = float((weights * yy).sum() / total) + y0
    spread = float(
        (weights * ((xx + x0 - cx) ** 2 + (yy + y0 - cy) ** 2)).sum() / total
    )
    return cx, cy, total, spread


def extract_stamp(
    subtracted: np.ndarray, cx: float, cy: float, radius: int = STAMP_RADIUS
) -> np.ndarray | None:
    """Resample a normalized cutout centered on a measured position."""
    ix, iy = round(cx), round(cy)
    if not (
        radius + 2 <= ix < subtracted.shape[1] - radius - 2
        and radius + 2 <= iy < subtracted.shape[0] - radius - 2
    ):
        return None
    cutout = subtracted[
        iy - radius - 2 : iy + radius + 3, ix - radius - 2 : ix + radius + 3
    ]
    if not np.isfinite(cutout).all():
        return None
    moved = ndimage.shift(cutout, (iy - cy, ix - cx), order=3, mode="nearest")
    stamp = moved[2:-2, 2:-2]
    total = stamp.sum()
    return stamp / total if total > 0 else None


def detect_frame(
    frame: FrameData,
    snr_peak: float = DETECTION_SNR_PEAK,
    snr_region: float = DETECTION_SNR_REGION,
) -> FrameResult:
    image = frame.image.astype(np.float64)
    valid = np.isfinite(image)
    background, noise = background_noise(image)
    subtracted = np.where(valid, image - background, np.nan)
    snr_map = subtracted / noise
    filled = np.nan_to_num(snr_map, nan=0.0)
    # Distance to the nearest invalid pixel or frame edge, counting the border as invalid.
    padded = np.pad(valid, 1, constant_values=False)
    edge_distance = ndimage.distance_transform_edt(padded)[1:-1, 1:-1]
    peaks = peak_local_max(
        filled, min_distance=2, threshold_abs=snr_peak, exclude_border=False
    )
    labels, _ = ndimage.label(filled >= snr_region)
    candidates = []
    for y, x in peaks:
        if not valid[y, x] or labels[y, x] == 0:
            continue
        window_valid, *_ = _window(valid, int(x), int(y), APERTURE_RADIUS)
        valid_fraction = float(window_valid.mean())
        if valid_fraction < DETECTION_VALID_APERTURE_MIN:
            continue
        cx, cy, flux, spread = _centroid(
            np.nan_to_num(subtracted, nan=0.0), valid, int(x), int(y)
        )
        if flux <= 0:
            continue
        peak = float(subtracted[y, x])
        flagged = 0.0
        if frame.retained_flags is not None:
            window_flags, *_ = _window(frame.retained_flags, int(x), int(y), 1)
            flagged = float(window_flags.mean())
        wave = bandwidth = np.nan
        if frame.wavelength is not None:
            window_wave, *_ = _window(frame.wavelength, int(x), int(y), 1)
            wave = (
                float(np.nanmedian(window_wave))
                if np.isfinite(window_wave).any()
                else np.nan
            )
        if frame.bandwidth is not None:
            window_bw, *_ = _window(frame.bandwidth, int(x), int(y), 1)
            bandwidth = (
                float(np.nanmedian(window_bw))
                if np.isfinite(window_bw).any()
                else np.nan
            )
        candidates.append(
            {
                "x": cx,
                "y": cy,
                "snr": float(filled[y, x]),
                "peak": peak,
                "flux": flux,
                "ratio": peak / flux,
                "spread": spread,
                "flag_fraction": flagged,
                "edge": float(edge_distance[y, x]),
                "valid_fraction": valid_fraction,
                "wavelength": wave,
                "bandwidth": bandwidth,
                "px": int(x),
                "py": int(y),
            }
        )
    # Bright, isolated sources define this frame's PSF and the compactness reference.
    positions = (
        np.array([[c["x"], c["y"]] for c in candidates])
        if candidates
        else np.empty((0, 2))
    )
    stars = []
    for index, item in enumerate(candidates):
        if item["snr"] < DETECTION_BRIGHT_STAR_SNR or item["flag_fraction"] > 0:
            continue
        distances = np.hypot(*(positions - positions[index]).T)
        if (np.delete(distances, index) < ISOLATION_PIXELS).any():
            continue
        stars.append(item)
    fwhm = DEFAULT_FWHM_PIXELS
    stamp = None
    reference_ratio = np.nan
    if len(stars) >= 3:
        sigma = np.sqrt(np.median([s["spread"] for s in stars]) / 2)
        fwhm = max(MIN_FWHM_PIXELS, FWHM_PER_SIGMA * float(sigma))
        reference_ratio = float(np.median([s["ratio"] for s in stars]))
        stamps = [
            extract_stamp(np.nan_to_num(subtracted, nan=0.0), s["x"], s["y"])
            for s in stars
        ]
        stamps = [s for s in stamps if s is not None]
        if stamps:
            stamp = np.median(stamps, axis=0)
            stamp = stamp / stamp.sum()
    elif candidates:
        reference_ratio = float(np.median([c["ratio"] for c in candidates]))
    detections = []
    for item in candidates:
        sigma_pixels = max(
            DETECTION_MIN_SIGMA_PIXELS, fwhm / (FWHM_PER_SIGMA * item["snr"])
        )
        if item["flag_fraction"] > 0:
            # Saturated or nonlinear cores bias the centroid.
            sigma_pixels *= DETECTION_SATURATED_SIGMA_FACTOR
        detections.append(
            Detection(
                frame=-1,
                x=item["x"],
                y=item["y"],
                snr=item["snr"],
                peak=item["peak"],
                flux=item["flux"],
                compactness=item["ratio"] / reference_ratio
                if np.isfinite(reference_ratio) and reference_ratio > 0
                else 1.0,
                flag_fraction=item["flag_fraction"],
                edge_distance=item["edge"],
                valid_fraction=item["valid_fraction"],
                wavelength_um=item["wavelength"],
                bandwidth_um=item["bandwidth"],
                sigma_pixels=sigma_pixels,
            )
        )
    return FrameResult(detections, fwhm, stamp, background, noise, snr_map)
