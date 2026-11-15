"""Spectrum of one sky position from raw SPHEREx exposures, by PSF-fitting photometry.

Each exposure shows the position at one wavelength (the filter varies across the detector),
so a spectrum is built by measuring the source in every exposure that covers it. Each
measurement fits the exposure's own effective PSF plus a flat background to the pixels
around the position, weighting by the VARIANCE plane and ignoring pixels with bad FLAGS.
The result is a flux density in Jy with a 1-sigma error. Exposures are taken on different
dates, so a variable source mixes epochs.
"""

import logging
import os
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from urllib.parse import urlparse

import numpy as np
from astropy.io import fits
from astropy.wcs import WCS
from discover import discover
from inspect_fits import cloud_location
from scipy.ndimage import shift as subpixel_shift
from wavelength import wavelength_at_position

HALF = 10  # fit an 21 x 21 pixel box around the position
MIN_UM, MAX_UM = 0.7, 5.3
MAX_EXPOSURES = 120
OVERSAMPLE = 5  # the effective PSF is 33 x 33 samples, each 1/5 of a detector pixel, centred on (16, 16)
PSF_SIZE, PSF_CENTRE = 33, 16
ARCSEC2_PER_SR = (180 * 3600 / np.pi) ** 2
# FLAGS bits that make a pixel unusable. SOURCE (2^21) only says a known source is there.
# Deliberately differs from inspect_fits.QUALITY_BAD_MASK used for imagery: it adds GHOST_FPA (23, light from
# a bright source on another detector), because ghost light adds directly to a measured flux, as GHOST (22) and
# GHOST_EXT (24) do, which both masks drop. It leaves out 29, which the QR3 FLAGS header (MSKN/MSKM keywords,
# l2b-v27) does not define. The 5% systematic below was measured with this exact set.
BAD_BITS = sum(
    1 << bit
    for bit in (
        0,
        1,
        2,
        6,
        7,
        9,
        10,
        11,
        14,
        15,
        17,
        19,
        20,
        22,
        23,
        24,
        25,
        26,
        27,
        28,
    )
)
MIN_PIXELS = 60  # of 441: fewer usable pixels cannot constrain the fit
# Measured on five steady stars (WISE W1 9.0 to 10.1 mag near R Draconis, July to October 2026), using
# exposures where at least MIN_COVERAGE of the star's light lands on usable pixels: scatter about a smooth
# curve was 2.1 to 2.4% (detector 4) and 3.9 to 4.9% (detector 1), and flux at 3.37 um was 2 to 9% below
# WISE W1 (median 3%). A 5% systematic term in quadrature covers both.
SYSTEMATIC = 0.05
# Share of the source's light that must fall on usable pixels. Below it the core is saturated or masked and
# the fit extrapolates; on R Draconis (saturated) the share was 0 and fitted fluxes reached 1e19 mJy.
MIN_COVERAGE = 0.7
# Outcomes of one exposure that give no point. Every covering exposure ends as a point or one of these.
MASKED = "masked"  # the source's light is mostly on saturated or masked pixels, or too few pixels are usable
EDGE = "edge"  # the position is off the detector or within HALF pixels of its edge, so no full window exists
FAILED = "failed"  # the exposure could not be read
# Bump with any change to what the measurement returns or how it is made; the site refuses other versions.
ENGINE = 9
# FLAGS planes that describe contamination of a pixel by something other than the source itself.
CONTAMINATION = (
    "GHOST",
    "GHOST_FPA",
    "GHOST_EXT",
    "STREAK",
    "BLOOM",
    "SNOWBALL",
    "HALO",
    "CROSSTALK",
    "PERSIST",
    "OUTLIER",
)


def flag_masks(header):
    """Plane name -> bit mask from the FLAGS extension header (MSKNnnnn / MSKMnnnn cards)."""
    masks = {}
    for key, value in header.items():
        if key.startswith("MSKN") and isinstance(value, str):
            mask = header.get("MSKM" + key[4:])
            if isinstance(mask, int):
                masks[value.strip()] = mask
    return masks


def contamination(flags, masks):
    """Contamination flag names set within the fitted window, and within the 3 x 3 pixels at the source."""
    core = flags[HALF - 1 : HALF + 2, HALF - 1 : HALF + 2]
    near, at_source = [], []
    for name in CONTAMINATION:
        mask = masks.get(name)
        if mask is None:
            continue
        if ((flags & mask) != 0).any():
            near.append(name)
        if ((core & mask) != 0).any():
            at_source.append(name)
    return near, at_source


def pixel_model(psf, offset):
    """Detector-pixel model of the source: the oversampled PSF moved by offset, summed per pixel."""
    size = 2 * HALF + 1
    padded = np.zeros((size * OVERSAMPLE, size * OVERSAMPLE))
    centre = size * OVERSAMPLE // 2
    lo = centre - PSF_CENTRE
    padded[lo : lo + PSF_SIZE, lo : lo + PSF_SIZE] = psf
    moved = subpixel_shift(
        padded,
        (offset[1] * OVERSAMPLE, offset[0] * OVERSAMPLE),
        order=3,
        mode="constant",
    )
    return moved.reshape(size, OVERSAMPLE, size, OVERSAMPLE).sum(axis=(1, 3))


def fit_point_source(image, variance, flags, psf, offset):
    """Fit amplitude * PSF + background; returns (amplitude, error, reduced_chi2, pixels) or None.

    psf is the 33 x 33 oversampled effective PSF (sums to 1); offset is the (dx, dy) of the source
    from the centre of the box's middle pixel. The amplitude is the sum of the source's pixel
    values (image units x pixels).
    """
    model = pixel_model(psf, offset)
    good = (
        np.isfinite(image)
        & np.isfinite(variance)
        & (variance > 0)
        & ((flags & BAD_BITS) == 0)
    )
    if good.sum() < MIN_PIXELS:
        return None
    weight = np.where(good, 1.0 / np.where(variance > 0, variance, 1.0), 0.0)
    design = np.stack([model.ravel(), np.ones(model.size)], axis=1)
    w = weight.ravel()
    normal = design.T @ (design * w[:, None])
    try:
        covariance = np.linalg.inv(normal)
    except np.linalg.LinAlgError:
        return None
    y = np.where(good, image, 0.0).ravel()
    amplitude, background = covariance @ (design.T @ (w * y))
    residual = (y - design @ np.array([amplitude, background])) * np.sqrt(w)
    dof = int(good.sum()) - 2
    chi2 = float((residual**2).sum() / dof) if dof > 0 else float("nan")
    # Share of the source's light that lands on usable pixels: low when the core is saturated or masked.
    coverage = float((model * good).sum() / model.sum()) if model.sum() > 0 else 0.0
    return (
        float(amplitude),
        float(np.sqrt(covariance[0, 0])),
        chi2,
        int(good.sum()),
        coverage,
    )


def read_point(filesystem, row, ra, dec):
    """One exposure's measurement at the position, or MASKED or EDGE when it gives none."""
    uri = cloud_location(row["cloud_access"], row["access_url"])
    with filesystem.open(uri.removeprefix("s3://"), "rb", block_size=1 << 20) as handle:
        if row.get("index_etag") and handle.details.get("ETag") != row["index_etag"]:
            raise ValueError("Source object changed after indexing")
        if row.get("index_etag"):
            handle.read_kw = {**handle.read_kw, "IfMatch": row["index_etag"]}
        with fits.open(handle, use_fsspec=False) as hdul:
            return measure_point(hdul, row, ra, dec)


def measure_point(hdul, row, ra, dec):
    header = hdul["IMAGE"].header
    x, y = (float(v) for v in WCS(header, naxis=2).all_world2pix(ra, dec, 0))
    xi, yi = round(x), round(y)
    if not (
        HALF <= xi < header["NAXIS1"] - HALF and HALF <= yi < header["NAXIS2"] - HALF
    ):
        return EDGE
    window = (slice(yi - HALF, yi + HALF + 1), slice(xi - HALF, xi + HALF + 1))
    image = np.asarray(hdul["IMAGE"].section[window], dtype=float)
    variance = np.asarray(hdul["VARIANCE"].section[window], dtype=float)
    flags = np.asarray(hdul["FLAGS"].section[window]).astype(np.int64)
    masks = flag_masks(hdul["FLAGS"].header)
    epsf = hdul["EPSF"].data
    # The PSF varies across the detector: use the bin whose centre is nearest the source.
    distance = (epsf["XCENTER"] - x) ** 2 + (epsf["YCENTER"] - y) ** 2
    psf = np.asarray(epsf["EPSF"][int(np.argmin(distance))], dtype=float).reshape(
        33, 33
    )
    omega = (
        float(header["OMEGA_MEDIAN"]) / ARCSEC2_PER_SR
    )  # pixel solid angle, header gives arcsec^2
    wavelength, bandwidth = wavelength_at_position(hdul, ra, dec)
    if not (
        np.isfinite(wavelength)
        and np.isfinite(bandwidth)
        and wavelength > 0
        and bandwidth > 0
    ):
        raise ValueError("Invalid spectral wavelength or bandwidth")
    fit = fit_point_source(image, variance, flags, psf, (x - xi, y - yi))
    if fit is None:
        return MASKED
    amplitude, error, chi2, pixels, coverage = fit
    if coverage < MIN_COVERAGE:
        return MASKED
    near, at_source = contamination(flags, masks)
    to_jy = omega * 1e6  # MJy/sr per pixel -> Jy
    flux = amplitude * to_jy
    # The fit's chi-square says how far the PSF model misses; scale the formal error by it.
    statistical = error * to_jy * max(1.0, float(np.sqrt(chi2)))
    return {
        "wavelength_um": wavelength,
        "bandwidth_um": bandwidth,
        "flux_jy": flux,
        "error_jy": float(np.hypot(statistical, SYSTEMATIC * abs(flux))),
        "snr": flux / statistical if statistical > 0 else 0.0,
        "chi2": chi2,
        "pixels": pixels,
        "psf_coverage": coverage,
        "flags_near": near,
        "flags_at_source": at_source,
        "detector": row["energy_bandpassname"],
        "observed_at": row["observed_at"],
        "source_id": row["source_id"],
        "release": row["release"],
    }


class SpectrumLimitError(ValueError):
    """The selected interval contains too many exposures for one spectrum."""


def latest_exposures(products):
    """Keep one processing revision per physical observation and detector."""
    preferred = {}
    for product in products:
        identity = (product["observation_id"], product["detector"])
        rank = (
            tuple(product["revision"]),
            "_retry-" in product["processing_version"],
            product["source_id"],
        )
        if identity not in preferred or rank > preferred[identity][0]:
            preferred[identity] = (rank, product)
    return sorted(
        (product for _, product in preferred.values()),
        key=lambda product: (product["observed_at"], product["source_id"]),
    )


def spectrum(ra, dec, start, end, workers=6):
    """Measurements sorted by wavelength for DR1 and QR3 exposures at one position."""
    import s3fs

    region = {
        "id": "spectrum",
        "ra": ra,
        "dec": dec,
        "size_deg": 0.01,
        "pixel_scale_arcsec": 6.2,
        "collection": "spherex_dr1_qr3",
        "_request_limit": 5000,
        "start": start,
        "end": end,
    }
    products = discover(region, {"id": "spectrum", "min_um": MIN_UM, "max_um": MAX_UM})
    selected = latest_exposures(products)
    if len(selected) > MAX_EXPOSURES:
        raise SpectrumLimitError(
            f"More than {MAX_EXPOSURES} exposures match. Choose a shorter date range."
        )
    rows = []
    for product in selected:
        metadata = product["source_metadata"]
        uri = cloud_location(metadata.get("cloud_access"), product["source_url"])
        if product["source_id"] != uri:
            raise ValueError("Source identity does not match its public S3 location")
        rows.append(
            {
                **metadata,
                "observed_at": product["observed_at"].isoformat(),
                "source_id": uri,
                "release": urlparse(uri).path.lstrip("/").split("/", 1)[0],
            }
        )
    # The container's environment holds the private bucket's endpoint (AWS_ENDPOINT_URL_S3), so name
    # NASA's public AWS endpoint explicitly, as region processing does.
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
    )

    errors = []

    def one(row):
        try:
            return read_point(filesystem, row, ra, dec)
        except (OSError, ValueError, KeyError) as error:
            logging.getLogger(__name__).warning(
                "Spectrum read failed for %s: %r", row.get("obs_id"), error
            )
            errors.append(
                "An archive exposure could not be read. Wait a minute and try again."
            )
            return FAILED

    with ThreadPoolExecutor(workers) as pool:
        outcomes = list(pool.map(one, rows))
    return {
        "engine": ENGINE,
        "index_complete": all(
            product["source_metadata"].get("index_complete", True)
            for product in products
        ),
        **tally(outcomes),
        "first_error": errors[0] if errors else None,
    }


def tally(outcomes):
    """Counts per outcome; covering always equals points + masked + edge + failed."""
    points = sorted(
        (o for o in outcomes if isinstance(o, dict)), key=lambda p: p["wavelength_um"]
    )
    return {
        "covering": len(outcomes),
        "points": points,
        "masked": outcomes.count(MASKED),
        "edge": outcomes.count(EDGE),
        "failed": outcomes.count(FAILED),
    }


MAX_DAYS = 125
SLOTS = threading.BoundedSemaphore(2)  # a container reads at most two spectra at once


def handle(query):
    """Validate query parameters and run one spectrum: returns (HTTP status, JSON body)."""
    try:
        ra, dec = float(query["ra"]), float(query["dec"])
        start = datetime.fromisoformat(query["start"]).replace(tzinfo=UTC)
        end = datetime.fromisoformat(query["end"]).replace(tzinfo=UTC)
        if not (0 <= ra <= 360 and -90 <= dec <= 90 and start < end):
            raise ValueError
    except (KeyError, ValueError):
        return 400, {"error": "Provide ra, dec, start and end (ISO dates)."}
    if (end - start).days > MAX_DAYS:
        return 400, {"error": f"Choose at most {MAX_DAYS} days."}
    if not SLOTS.acquire(blocking=False):
        return 429, {"error": "Spectra are busy right now. Try again in a minute."}
    try:
        return 200, spectrum(ra, dec, start, end)
    except SpectrumLimitError as error:
        return 400, {"error": str(error)}
    except Exception as error:  # noqa: BLE001 - contain archive and measurement failures at the HTTP boundary
        logging.getLogger(__name__).warning(
            "Spectrum request failed (%s)", type(error).__name__
        )
        return 502, {
            "error": "SPHEREx archive exposures could not be read. Wait a minute and try again, or choose fewer dates. If this continues, report the selected region and time."
        }
    finally:
        SLOTS.release()
