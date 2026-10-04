"""
Inspect a SPHEREx FITS file and print key header info for the October 4 milestone check.
Usage: python inspect_fits.py <url_or_path>
"""
import sys
import os
import json
import functools
import truststore

if __name__ == "__main__":
    # Configure TLS before HTTP libraries cache SSLContext references.
    truststore.inject_into_ssl()

import requests
import io
from urllib.parse import urlparse
from astropy.io import fits
from astropy.wcs import WCS
import numpy as np

# Allow running from any working directory
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from logger import get_logger

logger = get_logger("inspect_fits")

# Bits that indicate genuinely unusable data (not photometry masking).
# SOURCE (bit 21) is intentionally excluded — it marks pixels near known stars
# for photometry masking, which is normal and expected at 30-40% in typical fields.
_QUALITY_BAD_BITS = (
    0,   # TRANSIENT — cosmic ray / transient during SUR
    1,   # OVERFLOW — detector overflow
    2,   # SUR_ERROR — data handling error
    6,   # NONFUNC — permanently dead pixel
    7,   # DICHROIC — low-throughput corner pixels (bands 3-4)
    9,   # MISSING_DATA — lost on downlink
    10,  # HOT — noisy pixel
    11,  # COLD — unresponsive pixel
    14,  # PHANMISS — phantom pixel correction failed
    15,  # NONLINEAR — nonlinearity correction failed
    17,  # PERSIST — persistence from prior bright source
    19,  # OUTLIER — outlier detection module
    20,  # CROSSTALK — electrical crosstalk
    22,  # GHOST — optical ghost from source in frame
    24,  # GHOST_EXT — ghost from source outside FOV
    25,  # STREAK — satellite/orbital streak
    26,  # BLOOM — source blooming
    27,  # SNOWBALL — large electron release event
    28,  # HALO — transient halo (caution recommended)
    29,  # SATELLITE_HALO — satellite streak halo
)
# NOT in bad list (keep):
#   21 SOURCE  — known star/SSO masking; normal, expected at 30-40%
#   12 FULLSAMPLE — informational only
#   23 GHOST_FPA — currently unused, will be removed in Year 2
_QUALITY_BAD_MASK: int = sum(1 << b for b in _QUALITY_BAD_BITS)

SEED_PAIRS = {
    "2025": "https://irsa.ipac.caltech.edu/ibe/data/spherex/qr2/level2/2025W33_2C/l2b-v20-2025-267/1/level2_2025W33_2C_0253_1D1_spx_l2b-v20-2025-267.fits",
    "2026": "https://irsa.ipac.caltech.edu/ibe/data/spherex/qr2/level2/2026W16_1A/l2b-v24-2026-110/1/level2_2026W16_1A_0482_1D1_spx_l2b-v24-2026-110.fits",
}

# Local cache filenames for full FITS files (used by inspect_fits standalone)
SEED_PAIR_CACHE = {
    "2025": "pipeline/data/level2_2025W33_2C_0253_1D1_spx_l2b-v20-2025-267.fits",
    "2026": "pipeline/data/level2_2026W16_1A_0482_1D1_spx_l2b-v24-2026-110.fits",
}

# Cutout cache paths — ~5 MB each vs 68 MB full files; used by run.py
SEED_PAIR_CUTOUT_CACHE = {
    "2025": "pipeline/data/cutout_2025_ra270.0_dec66.5607.fits",
    "2026": "pipeline/data/cutout_2026_ra270.0_dec66.5607.fits",
}

MAX_FITS_BYTES = 200 * 1024 * 1024  # 200 MB

_ALLOWED_HOSTS = {"irsa.ipac.caltech.edu"}


def _validate_fits_url(url: str) -> None:
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError(f"Disallowed URL scheme: {parsed.scheme!r}")
    if parsed.hostname not in _ALLOWED_HOSTS:
        raise ValueError(f"Disallowed host: {parsed.hostname!r}. Allowed: {_ALLOWED_HOSTS}")


def build_cutout_url(url: str, ra: float, dec: float, size_deg: float) -> str:
    """
    Append IRSA IBE cutout parameters to a full FITS URL.
    Returns a URL that the IBE serves as a spatially subsetted FITS file.
    Size is expressed in degrees; IBE also accepts arcmin and pix.
    """
    return f"{url}?center={ra},{dec}&size={size_deg}deg"


@functools.lru_cache(maxsize=None)
def _fetch_fullframe_crpix(url: str) -> tuple[float, float] | None:
    """
    Fetch only the first 80 KB of the full FITS file via HTTP Range to extract
    CRPIX1/CRPIX2 from the IMAGE header.  Returns (crpix1, crpix2) or None.
    Result is memoised so repeated calls for the same URL (e.g. many tiles from
    one source file at Oct 25 scale) make only one network request.
    """
    _validate_fits_url(url)
    try:
        r = requests.get(url, headers={"Range": "bytes=0-81919"}, timeout=30, allow_redirects=False)
        if r.status_code not in (200, 206):
            return None
        if len(r.content) > 1 << 20:  # server ignored Range header and sent full file
            return None
        with fits.open(io.BytesIO(r.content), ignore_missing_simple=True) as hdul:
            for hdu in hdul:
                h = hdu.header
                if "CRPIX1" in h and "CRPIX2" in h and hdu.name == "IMAGE":
                    return float(h["CRPIX1"]), float(h["CRPIX2"])
        return None
    except Exception as e:
        logger.debug(f"Range request for full-frame CRPIX failed (non-fatal): {e}")
        return None


def fetch_fits(
    url: str,
    cache_path: str = None,
    cutout_ra: float = None,
    cutout_dec: float = None,
    cutout_size_deg: float = None,
) -> fits.HDUList:
    """
    Fetch a FITS file from IRSA (optionally as a spatial cutout).

    If cutout_ra/dec/size_deg are given, requests only the specified region
    from IRSA's IBE cutout service (~5-6 MB vs 68 MB full file).
    All extensions (IMAGE, FLAGS, VARIANCE, ZODI, PSF, WCS-WAVE) are preserved.

    When fetching a cutout, the full-frame CRPIX1/CRPIX2 are stored as
    CRPIX1FF/CRPIX2FF in the IMAGE header of the cached file.  This lets
    wavelength.py convert cutout-local pixel coordinates to full-frame
    detector coordinates before looking up the WCS-WAVE table.
    """
    use_cutout = cutout_ra is not None and cutout_dec is not None and cutout_size_deg is not None
    fetch_url = build_cutout_url(url, cutout_ra, cutout_dec, cutout_size_deg) if use_cutout else url
    _validate_fits_url(fetch_url)

    if cache_path and os.path.exists(cache_path):
        logger.info(f"Loading from cache: {cache_path}")
        return fits.open(cache_path)

    mode = f"cutout {cutout_size_deg}deg" if use_cutout else "full file"
    logger.info(f"Fetching {mode}: {fetch_url} ...")
    r = requests.get(fetch_url, stream=True, timeout=120, allow_redirects=False)
    r.raise_for_status()
    chunks = []
    total = 0
    for chunk in r.iter_content(chunk_size=1 << 20):
        total += len(chunk)
        if total > MAX_FITS_BYTES:
            raise ValueError(f"FITS download exceeds {MAX_FITS_BYTES // (1<<20)} MB limit")
        chunks.append(chunk)
    data = b"".join(chunks)
    logger.info(f"  Downloaded {len(data) / 1e6:.1f} MB")

    if use_cutout:
        # Embed full-frame CRPIX into the cutout so wavelength extraction can
        # convert cutout-local pixel coordinates to full-frame detector coordinates.
        ff_crpix = _fetch_fullframe_crpix(url)
        if ff_crpix is not None:
            crpix1_ff, crpix2_ff = ff_crpix
            logger.info(f"  Full-frame FFRAME_X={crpix1_ff}  FFRAME_Y={crpix2_ff} (embedded in cutout header)")
            hdul_patch = fits.open(io.BytesIO(data))
            try:
                img_hdr = hdul_patch["IMAGE"].header
                img_hdr["FFRAME_X"] = (crpix1_ff, "Full-frame CRPIX1 for WCS-WAVE lookup")
                img_hdr["FFRAME_Y"] = (crpix2_ff, "Full-frame CRPIX2 for WCS-WAVE lookup")
                patched_buf = io.BytesIO()
                hdul_patch.writeto(patched_buf)
                data = patched_buf.getvalue()
            finally:
                hdul_patch.close()
        else:
            logger.warning("  Could not retrieve full-frame CRPIX; wavelength from cutout will use WCS-WAVE clamp")

    if cache_path:
        os.makedirs(os.path.dirname(cache_path), exist_ok=True)
        with open(cache_path, "wb") as f:
            f.write(data)
        logger.info(f"  Cached to {cache_path}")
    return fits.open(io.BytesIO(data))


def inspect(hdul: fits.HDUList, label: str) -> dict:
    logger.info(f"{'='*60}")
    logger.info(f"  {label}")
    logger.info(f"{'='*60}")
    logger.debug(f"Extensions: {[h.name for h in hdul]}")

    result = {
        "obsid": None,
        "date_obs": None,
        "ra_range": [None, None],
        "dec_range": [None, None],
        "flag_summary": {"total_pixels": 0, "flagged_pixels": 0, "flagged_pct": 0.0},
        "pixel_median": None,
        "nan_pct": None,
    }

    for ext in hdul:
        try:
            data_check = ext.data
        except Exception:
            data_check = None
        if data_check is None:
            continue
        h = ext.header
        logger.debug(f"--- {ext.name} ---")
        for key in ["NAXIS1", "NAXIS2", "BAND", "WAVELEN", "WAVELO", "WAVEHI",
                    "DATE-OBS", "MJD-OBS", "EXPTIME", "OBSID", "PROCVERS"]:
            if key in h:
                logger.debug(f"  {key}: {h[key]}")

        # Capture metadata from primary/first real extension
        if result["obsid"] is None and "OBSID" in h:
            result["obsid"] = str(h["OBSID"])
        if result["date_obs"] is None and "DATE-OBS" in h:
            result["date_obs"] = str(h["DATE-OBS"])

        # WCS sky coverage
        try:
            wcs = WCS(h, naxis=2)
            ny, nx = ext.data.shape[-2], ext.data.shape[-1]
            corners = wcs.all_pix2world([[0, 0], [nx, 0], [0, ny], [nx, ny]], 0)
            ra_range = (float(corners[:, 0].min()), float(corners[:, 0].max()))
            dec_range = (float(corners[:, 1].min()), float(corners[:, 1].max()))
            logger.info(f"  Sky coverage  RA  {ra_range[0]:.3f} – {ra_range[1]:.3f} deg")
            logger.info(f"                Dec {dec_range[0]:.3f} – {dec_range[1]:.3f} deg")
            # Store coverage from IMAGE extension preferentially
            if ext.name == "IMAGE" or result["ra_range"][0] is None:
                result["ra_range"] = list(ra_range)
                result["dec_range"] = list(dec_range)
        except Exception as e:
            logger.info(f"  WCS parse failed: {e}")

        if ext.name == "IMAGE":
            arr = ext.data.astype(float)
            finite = arr[np.isfinite(arr)]
            nan_pct = 100.0 * (1 - len(finite) / arr.size)
            pixel_median = float(np.median(finite)) if len(finite) > 0 else float("nan")
            logger.debug(f"  Pixel stats   min={finite.min():.4g}  max={finite.max():.4g}  "
                         f"median={pixel_median:.4g}  NaN%={nan_pct:.1f}")
            result["pixel_median"] = pixel_median
            result["nan_pct"] = nan_pct

        if ext.name == "FLAGS":
            try:
                flags_array = ext.data
                total_pixels = int(flags_array.size)
                # Total flagged (any bit set)
                flagged_pixels = int(np.count_nonzero(flags_array))
                flagged_pct = float(100.0 * flagged_pixels / total_pixels) if total_pixels > 0 else 0.0
                # Quality-bad only (bits that indicate unusable data, excluding SOURCE)
                quality_bad_pixels = int(np.count_nonzero(flags_array & _QUALITY_BAD_MASK))
                quality_bad_pct = float(100.0 * quality_bad_pixels / total_pixels) if total_pixels > 0 else 0.0
                # SOURCE-only (bit 21 — normal photometry masking of known stars)
                source_pixels = int(np.count_nonzero(flags_array & (1 << 21)))
                source_pct = float(100.0 * source_pixels / total_pixels) if total_pixels > 0 else 0.0
                logger.info(
                    f"  FLAGS summary total={total_pixels}  "
                    f"any_flagged={flagged_pct:.1f}%  "
                    f"quality_bad={quality_bad_pct:.1f}%  "
                    f"source_masked={source_pct:.1f}%"
                )
                result["flag_summary"] = {
                    "total_pixels": total_pixels,
                    "flagged_pixels": flagged_pixels,
                    "flagged_pct": flagged_pct,
                    "quality_bad_pixels": quality_bad_pixels,
                    "quality_bad_pct": quality_bad_pct,
                    "source_pixels": source_pixels,
                    "source_pct": source_pct,
                }
            except Exception as fe:
                logger.info(f"  FLAGS read error (truncated file?): {fe}")
                result["flag_summary"] = {
                    "total_pixels": 0, "flagged_pixels": 0, "flagged_pct": 0.0,
                    "quality_bad_pixels": 0, "quality_bad_pct": 0.0,
                    "source_pixels": 0, "source_pct": 0.0,
                }

    return result


def main() -> None:
    # Target position for WCS overlap check
    TARGET_RA = 270.0
    TARGET_DEC = 66.5607

    logger.info(f"Starting inspection run — target RA={TARGET_RA}, Dec={TARGET_DEC}")

    try:
        use_default = len(sys.argv) == 1
        if use_default:
            targets = list(SEED_PAIRS.values())
            labels = list(SEED_PAIRS.keys())
            cache_paths = list(SEED_PAIR_CACHE.values())
        else:
            targets = sys.argv[1:]
            labels = sys.argv[1:]
            cache_paths = [None] * len(targets)

        results = {}
        for label, url, cache_path in zip(labels, targets, cache_paths):
            try:
                hdul = fetch_fits(url, cache_path)
                result = inspect(hdul, label)
                results[label] = result
            except Exception as e:
                logger.error(f"ERROR for {label}: {e}", exc_info=True)

        # WCS overlap check (only when running default seed pairs)
        wcs_overlap_ok = False
        suitable = False
        rejection_reason = None

        if use_default and "2025" in results and "2026" in results:
            overlap_checks = []
            for yr, res in results.items():
                ra_lo, ra_hi = res["ra_range"]
                dec_lo, dec_hi = res["dec_range"]
                inside = (ra_lo is not None and ra_hi is not None and
                          dec_lo is not None and dec_hi is not None and
                          ra_lo <= TARGET_RA <= ra_hi and
                          dec_lo <= TARGET_DEC <= dec_hi)
                overlap_checks.append(inside)
                logger.info(f"WCS overlap check for {yr}: target RA={TARGET_RA}, Dec={TARGET_DEC} "
                            f"inside frame? {inside}")
            wcs_overlap_ok = all(overlap_checks)
            logger.info(f"wcs_overlap_ok = {wcs_overlap_ok}")

            # Suitability judgment
            # SOURCE flag (bit 21) is normal photometry masking of known stars; 30-40% is expected.
            # Only quality-bad bits (TRANSIENT, OVERFLOW, SUR_ERROR, NONFUNC, MISSING_DATA, HOT, COLD, NONLINEAR)
            # indicate genuinely unusable pixels. Threshold: >5% quality-bad is suspicious.
            QUALITY_BAD_THRESHOLD = 10.0  # full bad-bit list includes localised artifacts (PERSIST, GHOST, etc.)
            NAN_THRESHOLD = 10.0
            reasons = []
            if not wcs_overlap_ok:
                reasons.append("target position not in both frames")
            for yr, res in results.items():
                nan_pct = res.get("nan_pct") or 0.0
                quality_bad_pct = res["flag_summary"]["quality_bad_pct"]
                if nan_pct > NAN_THRESHOLD:
                    reasons.append(f"{yr} nan_pct={nan_pct:.1f}% > {NAN_THRESHOLD}%")
                if quality_bad_pct > QUALITY_BAD_THRESHOLD:
                    reasons.append(f"{yr} quality_bad_pct={quality_bad_pct:.1f}% > {QUALITY_BAD_THRESHOLD}%")

            suitable = len(reasons) == 0
            rejection_reason = "; ".join(reasons) if reasons else None
            logger.info(f"suitable = {suitable}")
            if rejection_reason:
                logger.info(f"rejection_reason = {rejection_reason}")

            # Write JSON output
            output = {
                "seed_pair": {yr: results[yr] for yr in ("2025", "2026")},
                "wcs_overlap_ok": wcs_overlap_ok,
                "suitable": suitable,
                "rejection_reason": rejection_reason,
            }
            out_path = "pipeline/data/inspection_result.json"
            os.makedirs(os.path.dirname(out_path), exist_ok=True)
            with open(out_path, "w") as f:
                json.dump(output, f, indent=2)

            logger.info(f"Inspection complete. suitable={suitable}, result written to {out_path}")

    except Exception:
        logger.error("Unhandled exception in main()", exc_info=True)
        raise


if __name__ == "__main__":
    main()
