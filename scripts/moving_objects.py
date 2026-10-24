"""Partial exposure frames with known-object predictions for moving-object regions."""

import logging
from pathlib import Path
from typing import Any

import numpy as np
from align import Rejected, make_output_wcs, registration_offset, shift_image
from astropy.io import fits
from cache import fetch_cached_fits
from config import MOVING_COVERAGE_MIN, MOVING_OVERLAP_MIN, MOVING_RETAINED_FLAG_BITS
from database import (
    defer_frame,
    existing_ids,
    group_lock,
    published_frames,
    reference_row,
    save_row,
)
from inspect_fits import QUALITY_BAD_MASK, fetch_fits
from known_objects import PREDICTION_WARNING, mark_coverage, predict_known_objects
from process import prepare, save_aligned
from publish import download_reference, publish_products
from render_preview import brightness_scale, render_preview

logger = logging.getLogger("run")
MOVING_QUALITY_BAD_MASK = QUALITY_BAD_MASK & ~sum(
    1 << bit for bit in MOVING_RETAINED_FLAG_BITS
)
RETAINED_FLAGS_WARNING = (
    "OVERFLOW and OUTLIER pixels are kept so bright and moving sources stay visible; "
    "OVERFLOW marks at least 5% nonlinearity."
)


def extend_coverage(covered: np.ndarray | None, image: np.ndarray) -> np.ndarray:
    """Earlier accepted frames keep their pixels; a later frame only fills uncovered sky."""
    if covered is None:
        return image.copy()
    return np.where(np.isfinite(covered), covered, image)


def overlap(covered: np.ndarray, image: np.ndarray) -> float:
    return float((np.isfinite(covered) & np.isfinite(image)).mean())


def process_moving_group(
    connection: Any,
    storage: Any,
    region: dict,
    wavelength: dict,
    products: list[dict],
    directory: Path,
    counts: dict,
    cache_directory: Path | None = None,
) -> None:
    cache_directory = cache_directory or directory / "cache"
    grid_id = wavelength["grid_id"]

    def reject(product: dict, error: Rejected) -> None:
        save_row(
            connection,
            product,
            region,
            wavelength,
            {
                "source_metadata": product["source_metadata"],
                "region": {"id": region["id"], "name": region["name"]},
            },
            rejection=str(error),
        )
        counts["rejected"] += 1
        logger.info("Rejected %s: %s", product["id"], error)

    with group_lock(connection, grid_id):
        known = existing_ids(connection, grid_id)
        root = reference_row(connection, grid_id)
        baseline = root["metadata"]["display_scale"] if root else None
        reference_id = str(root["id"]) if root else None
        wcs, _ = make_output_wcs(region)
        # One exposure rarely overlaps every other one, so register against all accepted coverage.
        covered = None
        for index, row in enumerate(published_frames(connection, grid_id)):
            path = directory / f"published-{index}.fits"
            download_reference(storage, row["aligned_key"], path)
            with fits.open(path, memmap=False) as hdul:
                covered = extend_coverage(
                    covered,
                    shift_image(
                        hdul["IMAGE"].data.astype(np.float32), wcs, row["shift"]
                    ),
                )
            path.unlink()
        prepared_frames = []
        for product in products:
            if product["id"] in known:
                counts["skipped"] += 1
                continue
            product_directory = directory / product["id"]
            product_directory.mkdir(exist_ok=True)
            source_path = product_directory / "source.fits"
            try:
                hit = fetch_cached_fits(
                    product, source_path, region, cache_directory, fetch_fits
                )
                metric = "cache_hits" if hit else "cache_misses"
                counts[metric] = counts.get(metric, 0) + 1
                prepared = prepare(
                    source_path,
                    region,
                    wavelength,
                    coverage_min=MOVING_COVERAGE_MIN,
                    bad_mask=MOVING_QUALITY_BAD_MASK,
                )
                product = {**product, "observed_at": prepared["observed_at"]}
                prepared_frames.append(
                    (product, prepared, source_path, product_directory)
                )
            except Rejected as error:
                reject(product, error)
            except Exception as error:  # noqa: BLE001
                # Each failed product remains retryable; a failed job preserves published rows.
                counts["failed"] += 1
                logger.error("Processing failed for %s: %s", product["id"], error)
        if covered is None:
            # The widest exposure anchors a new region's registration.
            prepared_frames.sort(
                key=lambda item: -item[1]["metadata"]["quality"]["valid_fraction"]
            )
        accepted, waiting = [], prepared_frames
        while waiting:
            remaining = []
            for item in waiting:
                product, prepared = item[0], item[1]
                image = prepared["image"]
                if covered is not None and overlap(covered, image) < MOVING_OVERLAP_MIN:
                    remaining.append(item)
                    continue
                try:
                    offset = registration_offset(
                        image if covered is None else covered,
                        image,
                        coverage_min=MOVING_OVERLAP_MIN,
                    )
                except Rejected as error:
                    reject(product, error)
                    continue
                reference_id = reference_id or product["id"]
                # Reference pixels share the anchor's coordinates; published arrays stay on their WCS grid.
                covered = extend_coverage(
                    covered, shift_image(image, wcs, offset["shift"])
                )
                quality = prepared["metadata"]["quality"]
                quality["registration_offset_pixels"] = offset["pixels"]
                quality["registration_shift_pixels"] = offset["shift"]
                quality["registration_reference"] = "anchor-coverage"
                quality["reference_id"] = reference_id
                prepared["metadata"]["warnings"] += [
                    f"This exposure covers {quality['valid_fraction']:.0%} of the region; uncovered sky is transparent.",
                    RETAINED_FLAGS_WARNING,
                ]
                accepted.append(item)
            if len(remaining) == len(waiting):
                break
            waiting = remaining
        for product, *_ in waiting:
            # Later exposures may bridge this frame to accepted coverage.
            defer_frame(connection, grid_id, product["id"])
            counts["waiting"] = counts.get("waiting", 0) + 1
            counts["deferred"] += 1
            logger.info("Deferred %s: no overlap with accepted coverage", product["id"])
        if not accepted:
            return
        scale = baseline or brightness_scale(
            [prepared["image"] for _, prepared, _, _ in accepted]
        )
        for index, (product, prepared, source_path, product_directory) in enumerate(
            accepted
        ):
            try:
                metadata = prepared["metadata"]
                metadata["display_scale"] = scale
                metadata["source_metadata"] = product["source_metadata"]
                # Rows are immutable, so a failed lookup leaves the frame retryable.
                metadata["known_objects"] = predict_known_objects(source_path, region)
                mark_coverage(
                    metadata["known_objects"]["objects"],
                    np.isfinite(prepared["image"]),
                )
                metadata["warnings"].append(PREDICTION_WARNING)
                preview = render_preview(prepared["image"], scale, product_directory)
                aligned = save_aligned(prepared, product_directory / "aligned.fits")
                keys = publish_products(
                    storage,
                    product,
                    wavelength,
                    {"source": source_path, "aligned": aligned, "preview": preview},
                )
                save_row(connection, product, region, wavelength, metadata, keys=keys)
                counts["published"] += 1
                logger.info(
                    "Published %s with %s known objects",
                    product["id"],
                    len(metadata["known_objects"]["objects"]),
                )
            except Exception as error:  # noqa: BLE001
                counts["failed"] += 1
                logger.error("Publication failed for %s: %s", product["id"], error)
                # A new group cannot publish rows pointing to an unpublished reference.
                if not root and product["id"] == reference_id:
                    counts["deferred"] += len(accepted) - index - 1
                    break
