"""Discover, align, publish, and catalog developer-configured SPHEREx regions."""

import argparse
import json
import logging
import os
import sys
import tempfile
from collections import defaultdict
from pathlib import Path

import truststore

truststore.inject_into_ssl()

from align import Rejected, registration_offset
from astropy.io import fits
from cache import fetch_cached_fits
from config import dataset_id, load_config
from database import (
    connect,
    existing_ids,
    group_lock,
    keep_alive,
    reference_row,
    save_row,
    waiting_ids,
)
from discover import discover, discovery_session
from inspect_fits import fetch_fits
from logger import get_logger
from moving_objects import process_moving_group
from process import prepare, save_aligned
from publish import download_reference, publish_products, storage_client
from render_preview import brightness_scale, render_preview

logger = get_logger("run")
for name in ("botocore", "boto3", "s3transfer"):
    logging.getLogger(name).setLevel(logging.WARNING)


def process_group(
    connection,
    storage,
    region,
    wavelength,
    products,
    directory,
    counts,
    cache_directory=None,
):
    cache_directory = cache_directory or directory / "cache"
    grid_id = wavelength["grid_id"]
    with group_lock(connection, grid_id):
        known = existing_ids(connection, grid_id)
        reference = reference_row(connection, grid_id)
        baseline = None
        if reference:
            metadata = reference["metadata"]
            baseline = metadata["display_scale"]
            reference_path = directory / "reference.fits"
            download_reference(storage, reference["aligned_key"], reference_path)
            with fits.open(reference_path, memmap=False) as hdul:
                reference_image = hdul["IMAGE"].data.copy()
            reference_id = str(reference["id"])
        accepted = []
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
                prepared = prepare(source_path, region, wavelength)
                product = {**product, "observed_at": prepared["observed_at"]}
                if not reference and not accepted:
                    registration_offset(prepared["image"], prepared["image"])
                    reference_image = prepared["image"]
                    reference_id = product["id"]
                offset = registration_offset(reference_image, prepared["image"])
                prepared["metadata"]["quality"]["registration_offset_pixels"] = offset[
                    "pixels"
                ]
                prepared["metadata"]["quality"]["registration_shift_pixels"] = offset[
                    "shift"
                ]
                prepared["metadata"]["quality"]["reference_id"] = reference_id
                accepted.append((product, prepared, source_path, product_directory))
            except Rejected as error:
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
            except Exception as error:  # noqa: BLE001
                # Each failed product remains retryable; a failed job preserves published rows.
                counts["failed"] += 1
                logger.error("Processing failed for %s: %s", product["id"], error)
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
                logger.info("Published %s at %s", product["id"], keys["preview"])
            except Exception as error:  # noqa: BLE001
                # Each failed product remains retryable; a failed job preserves published rows.
                counts["failed"] += 1
                logger.error("Publication failed for %s: %s", product["id"], error)
                # A new group cannot publish rows pointing to an unpublished reference.
                if not reference and product["id"] == reference_id:
                    counts["deferred"] += len(accepted) - index - 1
                    break


def detect_candidates(
    connection, storage, region, wavelength, directory, counts
) -> None:
    """Candidate detection is a separate step: its failures are counted, never raised.

    They are not added to `failed`, so published frames, catch-up and snapshots are unaffected.
    """
    try:
        from detect_candidates import detect_grid

        for name, value in detect_grid(
            connection, storage, region, wavelength, directory / "candidates"
        ).items():
            counts[name] = counts.get(name, 0) + value
    except Exception as error:  # noqa: BLE001
        counts["candidates_failed"] = counts.get("candidates_failed", 0) + 1
        logger.error(
            "Candidate detection failed for %s/%s: %s",
            region["id"],
            wavelength["id"],
            error,
        )


def run(config, connection, storage, directory, cache_directory=None):
    cache_directory = cache_directory or directory / "cache"
    counts = {
        name: 0
        for name in (
            "discovered",
            "skipped",
            "rejected",
            "published",
            "deferred",
            "failed",
            "cache_hits",
            "cache_misses",
        )
    }
    pending = []
    for region in config["regions"]:
        for wavelength in region["wavelengths"]:
            try:
                known = existing_ids(connection, wavelength["grid_id"])
                waiting = (
                    waiting_ids(connection, wavelength["grid_id"])
                    if region.get("moving_objects")
                    else set()
                )
                products = discover(region, wavelength)
                counts["discovered"] += len(products)
                for product in products:
                    product["id"] = dataset_id(wavelength["grid_id"], product)
                    if product["id"] in known:
                        counts["skipped"] += 1
                    elif product["id"] in waiting:
                        counts["deferred"] += 1
                    else:
                        pending.append((region, wavelength, product))
            except Exception as error:  # noqa: BLE001
                # Each failed product remains retryable; a failed job preserves published rows.
                counts["failed"] += 1
                logger.error(
                    "Discovery failed for %s/%s: %s",
                    region["id"],
                    wavelength["id"],
                    error,
                )
    pending.sort(
        key=lambda item: (
            item[2]["observed_at"],
            item[2]["source_id"],
            item[2]["revision"],
        )
    )
    selected_sources = set()
    batches = defaultdict(list)
    definitions = {}
    for region, wavelength, product in pending:
        identity = (region["id"], product["source_id"], product["processing_version"])
        if (
            identity not in selected_sources
            and len(selected_sources) >= config["max_products"]
        ):
            counts["deferred"] += 1
            continue
        selected_sources.add(identity)
        key = wavelength["grid_id"]
        definitions[key] = (region, wavelength)
        batches[key].append(product)
    for key, products in batches.items():
        region, wavelength = definitions[key]
        group_directory = directory / key
        group_directory.mkdir()
        try:
            process = (
                process_moving_group if region.get("moving_objects") else process_group
            )
            process(
                connection,
                storage,
                region,
                wavelength,
                products,
                group_directory,
                counts,
                cache_directory,
            )
            if region.get("moving_objects"):
                detect_candidates(
                    connection, storage, region, wavelength, group_directory, counts
                )
        except Exception as error:  # noqa: BLE001
            counts["failed"] += 1
            logger.error(
                "Group failed for %s/%s: %s", region["id"], wavelength["id"], error
            )
    logger.info("Run summary: %s", json.dumps(counts, sort_keys=True))
    return counts


def combine_counts(atlas, frames):
    """Report moving-object frames beside atlas counts; both gate failure and catch-up."""
    counts = {**atlas, **{f"frames_{key}": value for key, value in frames.items()}}
    counts["failed"] += frames["failed"]
    counts["deferred"] += frames["deferred"]
    return counts


def report(counts, directory):
    processed = (
        counts.get("assessed", counts["published"])
        + counts["rejected"]
        + counts.get("frames_published", 0)
        + counts.get("frames_rejected", 0)
        + counts.get("waiting", 0)
        + counts.get("frames_waiting", 0)
    )
    catchup = counts["failed"] == 0 and counts["deferred"] > 0 and processed > 0
    (directory / "atlas-summary.json").write_text(
        json.dumps(counts, indent=2, sort_keys=True) + "\n"
    )
    output = os.environ.get("GITHUB_OUTPUT")
    if output:
        with open(output, "a") as file:
            file.write(f"catchup={str(catchup).lower()}\n")
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        if counts["failed"]:
            status = "Processing failed. Catch-up stopped; committed products remain available."
        elif counts["deferred"]:
            status = "Source backlog remains. Days with unassessed discovered revisions cannot become snapshots."
        elif "snapshots_ready" in counts and counts["snapshots_ready"] == 0:
            status = "Source backlog drained, but no atlas snapshot is ready. Inspect the exclusion logs."
        elif counts.get("comparisons_ready") == 0 and "snapshots_ready" not in counts:
            status = "Source backlog drained, but no suitable weekly comparison is ready. Inspect the exclusion logs."
        else:
            status = "Processing complete. New publications and total ready products are reported separately."
        with open(summary, "a") as file:
            file.write(
                f"## Atlas Pipeline\n\n{status}\n\n| Metric | Count |\n| --- | ---: |\n"
            )
            for name, count in sorted(counts.items()):
                file.write(f"| {name} | {count} |\n")
    if catchup:
        logger.info("Catch-up needed: %s source revisions deferred", counts["deferred"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--config", type=Path, default=Path(__file__).with_name("config.toml")
    )
    parser.add_argument(
        "--observations",
        action="store_true",
        help="Run the retained individual-observation pipeline",
    )
    parser.add_argument(
        "--region",
        action="append",
        help="Process only this configured region, without the atlas; repeat for more",
    )
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument(
        "--atlas-only", action="store_true", help="Process atlas cells only"
    )
    modes.add_argument(
        "--moving-only", action="store_true", help="Process moving-object regions only"
    )
    parser.add_argument(
        "--weekly", action="store_true", help="Rebuild retained weekly products"
    )
    args = parser.parse_args()
    config = load_config(args.config)
    if args.region:
        unknown = set(args.region) - {region["id"] for region in config["regions"]}
        if unknown:
            parser.error(f"Unknown region: {', '.join(sorted(unknown))}")
        config = {
            **config,
            "regions": [r for r in config["regions"] if r["id"] in args.region],
        }
    config["weekly"] = args.weekly
    if args.moving_only:
        config = {
            **config,
            "regions": [r for r in config["regions"] if r.get("moving_objects")],
        }
        config.pop("atlas", None)
    storage = storage_client()
    scratch = Path.cwd() / ".tmp"
    scratch.mkdir(exist_ok=True)
    with (
        connect(os.environ["DATABASE_URL"]) as connection,
        keep_alive(connection),
        discovery_session(connection),
        tempfile.TemporaryDirectory(prefix="atlas-", dir=scratch) as work,
    ):
        if "atlas" in config and not args.observations and not args.region:
            from cells import run_cells as run_atlas

            counts = run_atlas(
                config, connection, storage, Path(work), scratch / "atlas-cache"
            )
            moving = [
                region for region in config["regions"] if region.get("moving_objects")
            ]
            if moving and not args.atlas_only:
                frames = Path(work) / "moving-objects"
                frames.mkdir()
                counts = combine_counts(
                    counts,
                    run(
                        {**config, "regions": moving},
                        connection,
                        storage,
                        frames,
                        scratch / "atlas-cache",
                    ),
                )
        else:
            counts = run(
                config, connection, storage, Path(work), scratch / "atlas-cache"
            )
    report(counts, scratch)
    return 1 if counts["failed"] else 0


if __name__ == "__main__":
    sys.exit(main())
