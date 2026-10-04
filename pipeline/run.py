"""
Space Tekong — full pipeline run.
Fetch → validate → render previews → publish to S3 → write manifest.json.

Usage: python pipeline/run.py
Just:  just pipeline

Requires Docker (just start) for local S3Mock, or set AWS_ENDPOINT_URL_S3/
AWS_* env vars to point at a real Cloudflare R2 bucket.
"""
import os
import sys
from pathlib import Path

import truststore

if __name__ == "__main__":
    # Configure TLS before HTTP libraries cache SSLContext references.
    truststore.inject_into_ssl()

sys.path.insert(0, os.path.dirname(__file__))

from logger import get_logger
from manifest import Manifest, Region, Frame, Comparison, ImageGrid
from scripts.inspect_fits import (
    fetch_fits, inspect,
    SEED_PAIRS, SEED_PAIR_CACHE, SEED_PAIR_CUTOUT_CACHE,
)
from scripts.align import align_frames
from scripts.render_preview import render_previews
from scripts.wavelength import check_wavelength_compatibility
from scripts.publish import publish_run, public_url, preview_key

logger = get_logger("run")

TARGET_RA = 270.0
TARGET_DEC = 66.5607
REGION_NAME = "North Ecliptic Pole"
CUTOUT_SIZE_DEG = 0.35       # slightly larger than preview (0.3deg) to give alignment margin
QUALITY_BAD_THRESHOLD = 10.0
NAN_THRESHOLD = 10.0
WAVELENGTH_MISMATCH_WARN_UM = 0.005  # frames at incompatible wavelengths if gap exceeds this

OUT_DIR = Path(__file__).parent / "data"


def _build_frame_id(label: str) -> str:
    return f"spherex-{label}-ra{TARGET_RA:.1f}-dec{TARGET_DEC:.4f}"


def main() -> None:
    logger.info("=" * 60)
    logger.info("Space Tekong pipeline run")
    logger.info(f"Region: {REGION_NAME}  RA={TARGET_RA}  Dec={TARGET_DEC}")
    logger.info("=" * 60)

    # --- 1. Fetch + inspect both frames ---
    results: dict = {}
    fetch_errors: list[str] = []
    for label, url in SEED_PAIRS.items():
        cache_path = SEED_PAIR_CUTOUT_CACHE[label]
        try:
            hdul = fetch_fits(
                url, cache_path,
                cutout_ra=TARGET_RA, cutout_dec=TARGET_DEC,
                cutout_size_deg=CUTOUT_SIZE_DEG,
            )
            results[label] = inspect(hdul, label)
        except Exception as e:
            logger.error(f"Fetch/inspect failed for {label}: {e}", exc_info=True)
            fetch_errors.append(label)

    if fetch_errors:
        logger.error(f"Pipeline aborted — failed to fetch frames: {', '.join(fetch_errors)}")
        sys.exit(1)

    # --- 2. Validate ---
    reasons: list[str] = []
    for label, res in results.items():
        ra_lo, ra_hi = res["ra_range"]
        dec_lo, dec_hi = res["dec_range"]
        inside = (
            ra_lo is not None and ra_hi is not None
            and dec_lo is not None and dec_hi is not None
            and ra_lo <= TARGET_RA <= ra_hi
            and dec_lo <= TARGET_DEC <= dec_hi
        )
        if not inside:
            reasons.append(f"{label}: target RA/Dec not inside frame")
        nan_pct = res.get("nan_pct") or 0.0
        quality_bad_pct = res["flag_summary"]["quality_bad_pct"]
        if nan_pct > NAN_THRESHOLD:
            reasons.append(f"{label} nan_pct={nan_pct:.1f}% > {NAN_THRESHOLD}%")
        if quality_bad_pct > QUALITY_BAD_THRESHOLD:
            reasons.append(f"{label} quality_bad_pct={quality_bad_pct:.1f}% > {QUALITY_BAD_THRESHOLD}%")

    wcs_overlap_ok = not any("not inside frame" in r for r in reasons)
    suitable = len(reasons) == 0
    rejection_reason = "; ".join(reasons) if reasons else None

    if not suitable:
        logger.error(f"Pair not suitable: {rejection_reason}")
        logger.error("Pipeline aborted — no manifest written, previous catalog unchanged.")
        sys.exit(1)

    fits_paths = {label: SEED_PAIR_CUTOUT_CACHE[label] for label in ("2025", "2026")}

    # --- wavelength compatibility check ---
    wav_info = check_wavelength_compatibility(fits_paths, TARGET_RA, TARGET_DEC)
    for label in ("2025", "2026"):
        w = wav_info[label]
        if w["wavelength_um"] is not None:
            logger.info(f"{label} wavelength at target: {w['wavelength_um']:.4f} um  bw={w['bandwidth_um']:.4f} um")
        else:
            logger.warning(f"{label} wavelength extraction failed — frame may have incomplete WCS-WAVE data")
    if not wav_info["compatible"]:
        logger.warning(
            f"Wavelength mismatch: {wav_info['max_separation_um']:.4f} um between frames "
            f"(threshold {WAVELENGTH_MISMATCH_WARN_UM} um) — comparison may show spectral artefacts"
        )

    logger.info("Validation passed.")

    # --- 3. Align frames onto a common WCS grid ---
    alignment = align_frames(fits_paths, TARGET_RA, TARGET_DEC)
    registration_offset_arcsec = alignment["registration_offset_arcsec"]

    # --- 4. Render previews from aligned arrays ---
    preview_paths = render_previews(
        fits_paths, TARGET_RA, TARGET_DEC, OUT_DIR,
        aligned_arrays=alignment["arrays"],
    )

    # --- 5. Build manifest with placeholder preview URLs, then publish ---
    # Publish order matters: save manifest to disk FIRST, then upload everything
    # to S3. This ensures the manifest upload always reads the current run's data,
    # never a stale file from a prior run.
    frame_ids = {label: _build_frame_id(label) for label in ("2025", "2026")}
    out_path = str(OUT_DIR / "manifest.json")

    frames: list[Frame] = []
    for label in ("2025", "2026"):
        try:
            res = results[label]
            frame_id = frame_ids[label]
            quality_flags: list[str] = []
            qbp = res["flag_summary"]["quality_bad_pct"]
            if qbp > 0:
                quality_flags.append(f"quality_bad_pct={qbp:.1f}%")
            if label == "2025":
                # 2025 frame is pipeline l2b-v20; BLOOM/SNOWBALL/HALO added in 6.5.3 (2025-12-15)
                quality_flags.append("pipeline<6.5.3: BLOOM/SNOWBALL/HALO not flagged at source")
            frames.append(Frame(
                id=frame_id,
                obs_date=res.get("date_obs") or label,
                wavelength_um=wav_info[label]["wavelength_um"],
                bandwidth_um=wav_info[label]["bandwidth_um"],
                release_version=label,
                preview_url=public_url(preview_key(frame_id)),
                source_url=SEED_PAIRS[label],
                quality_flags=quality_flags,
                ra_range=tuple(res["ra_range"]),
                dec_range=tuple(res["dec_range"]),
            ))
        except Exception as e:
            logger.error(f"Failed to build manifest frame for {label}: {e}", exc_info=True)

    manifest = Manifest(
        region=Region(name=REGION_NAME, ra=TARGET_RA, dec=TARGET_DEC),
        frames=frames,
        image=ImageGrid(
            width=alignment["shape"][1],
            height=alignment["shape"][0],
            crpix=tuple(float(v) for v in alignment["wcs"].wcs.crpix),
            crval=tuple(float(v) for v in alignment["wcs"].wcs.crval),
            cdelt=tuple(float(v) for v in alignment["wcs"].wcs.cdelt),
        ),
        comparison=Comparison(
            status="no_visible_motion",
            warnings=[
                "8-month gap between frames",
                "frames use different processing versions: l2b-v20 vs l2b-v24",
            ],
            candidates=[],
            wcs_overlap_ok=wcs_overlap_ok,
            suitable=suitable,
            registration_offset_arcsec=registration_offset_arcsec,
            rejection_reason=rejection_reason,
        ),
    )

    manifest.save(out_path)
    logger.info(f"Manifest written: {out_path}")

    # --- 6. Upload to S3 (PNGs first, then manifest as catalog pointer) ---
    try:
        publish_run(preview_paths, out_path, frame_ids)
    except Exception as e:
        logger.error(
            f"S3 publish failed ({e}); manifest saved locally but catalog not updated. "
            "Run `just pipeline` again once S3 is available."
        )
        sys.exit(1)

    logger.info("Run complete.")


if __name__ == "__main__":
    main()
