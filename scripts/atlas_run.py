"""Resumable source assessments, closed-week mosaics, and atomic atlas publication."""

import itertools
import json
import logging
import time
from datetime import UTC, datetime, timedelta
from functools import partial

from align import Rejected, make_output_wcs
from atlas import (
    atlas_version,
    compare,
    fragment,
    mosaic,
    prepare_source,
    read_arrays,
    revision_id,
    week_start,
    write_arrays,
)
from cache import fetch_cached_fits
from database import group_lock
from discover import discover, json_value
from hips import TILE_ENCODING_VERSION, coverage, export_hips
from inspect_fits import fetch_fits
from psycopg.types.json import Jsonb
from publish import download_reference, upload_file
from render_preview import brightness_scale
from snapshots import build_snapshots

logger = logging.getLogger("run")


def assess(connection, storage, atlas, version, product, directory, cache, counts):
    identity = revision_id(version, product["source_id"], product["processing_version"])
    path = directory / "source.fits"
    groups = {}
    try:
        hit = fetch_cached_fits(
            product, path, atlas, cache, partial(fetch_fits, atlas=True)
        )
        counts["cache_hits" if hit else "cache_misses"] += 1
        source = prepare_source(path, atlas)
        if source["observed_at"].date() != product["observed_at"].date():
            raise Rejected("SIA and FITS observation days disagree")
        observed_at = source["observed_at"]
        for wave in atlas["wavelengths"]:
            try:
                arrays = fragment(source, wave)
                fragment_path = directory / "fragment.fits"
                write_arrays(fragment_path, arrays, source["target"])
                key = f"{version}/sources/{identity}/{wave['id']}/fragment.fits"
                upload_file(storage, fragment_path, key)
                groups[wave["id"]] = {
                    "status": "accepted",
                    "key": key,
                    "valid_pixels": int(arrays["count"].sum()),
                }
            except Rejected as error:
                groups[wave["id"]] = {"status": "rejected", "reason": str(error)}
        metadata = {
            "groups": groups,
            "source_metadata": product["source_metadata"],
            "observation_id": product["observation_id"],
            "detector": product["detector"],
            "revision": product["revision"],
            "fits_headers": json_value(source["headers"]),
        }
        if any(group["status"] == "accepted" for group in groups.values()):
            key = f"{version}/sources/{identity}/source.fits"
            upload_file(storage, path, key)
            metadata["source_key"] = key
    except Rejected as error:
        observed_at = product["observed_at"]
        metadata = {
            "groups": {
                wave["id"]: {"status": "rejected", "reason": str(error)}
                for wave in atlas["wavelengths"]
            },
            "source_metadata": product["source_metadata"],
            "revision": product["revision"],
        }
    with connection.transaction():
        connection.execute(
            """INSERT INTO atlas_sources (id, atlas_version, source_id, processing_version, observed_at, metadata)
                              VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT (id) DO NOTHING""",
            (
                identity,
                version,
                product["source_id"],
                product["processing_version"],
                observed_at,
                Jsonb(metadata),
            ),
        )
    if any(group["status"] == "accepted" for group in metadata["groups"].values()):
        counts["assessed"] += 1
    else:
        counts["rejected"] += 1
    logger.info("Assessed %s: %s", product["source_id"], json.dumps(metadata["groups"]))


def build_weeks(connection, storage, atlas, version, products, directory, counts):
    rows = {
        str(row["id"]): row
        for row in connection.execute(
            "SELECT id, source_id, processing_version, observed_at, metadata - 'fits_headers' - 'source_metadata' AS metadata FROM atlas_sources WHERE atlas_version=%s",
            (version,),
        )
    }
    weeks = {}
    for product in products:
        week = week_start(product["observed_at"])
        weeks.setdefault(week, []).append(
            revision_id(version, product["source_id"], product["processing_version"])
        )
    wcs, _ = make_output_wcs(atlas)
    now = datetime.now(UTC)
    ready_weeks = {}
    for week, ids in sorted(weeks.items()):
        if week < atlas["start"] or week + timedelta(days=7) > min(now, atlas["end"]):
            logger.info(
                "Week %s excluded: incomplete UTC week in the configured range",
                week.date(),
            )
            continue
        missing = sum(identity not in rows for identity in ids)
        logger.info(
            "Week %s: %s/%s source revisions assessed, %s pending",
            week.date(),
            len(ids) - missing,
            len(ids),
            missing,
        )
        if missing:
            counts["weeks_pending"] += 1
        else:
            counts["weeks_complete"] += 1
            ready_weeks[week] = ids
    for wave in atlas["wavelengths"]:
        ready = []
        for week, ids in ready_weeks.items():
            preferred = {}
            for row in rows.values():
                if (
                    week_start(row["observed_at"]) != week
                    or row["metadata"]["groups"][wave["id"]]["status"] != "accepted"
                ):
                    continue
                previous = preferred.get(row["source_id"])
                if (
                    previous is None
                    or row["metadata"]["revision"] > previous["metadata"]["revision"]
                ):
                    preferred[row["source_id"]] = row
            sources = sorted(preferred.values(), key=lambda row: str(row["id"]))
            if not sources:
                logger.info(
                    "Week %s/%s excluded: no accepted contributions",
                    week.date(),
                    wave["id"],
                )
                continue
            identity = revision_id(
                version,
                wave["id"],
                week.isoformat(),
                sorted(ids),
                [str(row["id"]) for row in sources],
            )
            existing = connection.execute(
                "SELECT * FROM atlas_mosaics WHERE id=%s", (identity,)
            ).fetchone()
            if existing:
                ready.append(existing)
                continue

            def fragments(sources=sources, wave=wave):
                for row in sources:
                    path = directory / "input.fits"
                    download_reference(
                        storage, row["metadata"]["groups"][wave["id"]]["key"], path
                    )
                    yield read_arrays(path)

            arrays = mosaic(fragments())
            path = directory / "mosaic.fits"
            write_arrays(path, arrays, wcs)
            key = f"{version}/weeks/{identity}/{wave['id']}/mosaic.fits"
            metadata = {
                "input_revisions": [str(row["id"]) for row in sources],
                "assessed_revisions": sorted(ids),
                "observations": [
                    {
                        "source_id": row["source_id"],
                        "processing_version": row["processing_version"],
                        "observed_at": row["observed_at"].isoformat(),
                    }
                    for row in sources
                ],
                "valid_fraction": float((arrays["weight"] > 0).mean()),
                "input_count": len(sources),
                "geometry": {
                    key: atlas[key]
                    for key in ("id", "ra", "dec", "size_deg", "pixel_scale_arcsec")
                },
            }
            import numpy as np

            metadata["wavelength_range_um"] = [
                float(np.nanmin(arrays["wavelength"])),
                float(np.nanmax(arrays["wavelength"])),
            ]
            metadata["bandwidth_range_um"] = [
                float(np.nanmin(arrays["bandwidth"])),
                float(np.nanmax(arrays["bandwidth"])),
            ]
            metadata["coverage_count_range"] = [
                int(arrays["count"].min()),
                int(arrays["count"].max()),
            ]
            upload_file(storage, path, key)
            with connection.transaction():
                connection.execute(
                    """INSERT INTO atlas_mosaics (id,atlas_version,freq,week_start,week_end,object_key,metadata)
                     VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (id) DO NOTHING""",
                    (
                        identity,
                        version,
                        wave["id"],
                        week,
                        week + timedelta(days=7),
                        key,
                        Jsonb(metadata),
                    ),
                )
            ready.append(
                {
                    "id": identity,
                    "week_start": week,
                    "week_end": week + timedelta(days=7),
                    "object_key": key,
                    "metadata": metadata,
                }
            )
            counts["mosaics"] += 1
        for a, b in itertools.pairwise(ready):
            identity = revision_id(
                version, wave["id"], str(a["id"]), str(b["id"]), TILE_ENCODING_VERSION
            )
            if connection.execute(
                "SELECT id FROM atlas_comparisons WHERE id=%s", (identity,)
            ).fetchone():
                continue
            try:
                publish_pair(
                    connection,
                    storage,
                    atlas,
                    wave,
                    version,
                    identity,
                    a,
                    b,
                    directory,
                    wcs,
                )
                counts["published"] += 1
            except Rejected as error:
                logger.info("Comparison %s excluded: %s", identity, error)
                counts["unsuitable_pairs"] += 1


def publish_pair(
    connection, storage, atlas, wave, version, identity, a, b, directory, wcs
):
    parts = []
    for row in (a, b):
        path = directory / "comparison.fits"
        download_reference(storage, row["object_key"], path)
        parts.append(read_arrays(path))
    shared, registration = compare(*parts)
    baseline = connection.execute(
        "SELECT metadata FROM atlas_comparisons WHERE atlas_version=%s AND freq=%s ORDER BY created_at,id LIMIT 1",
        (version, wave["id"]),
    ).fetchone()
    scale = (
        baseline["metadata"]["brightness_scale"]
        if baseline
        else brightness_scale([part["image"][shared] for part in parts])
    )
    pair_dir = directory / identity
    paths, tiles = export_hips(
        parts[0]["image"], parts[1]["image"], shared, wcs, scale, pair_dir, identity
    )
    prefix = f"{version}/comparisons/{identity}"
    assets = []
    for files in paths.values():
        for path in files:
            relative = path.relative_to(pair_dir).as_posix()
            upload_file(storage, path, f"{prefix}/{relative}")
            assets.append(relative)
    metadata = {
        "weeks": [
            {
                "start": row["week_start"].isoformat(),
                "end": row["week_end"].isoformat(),
                **row["metadata"],
            }
            for row in (a, b)
        ],
        "brightness_scale": scale,
        "registration": registration,
        "coverage": coverage(shared, wcs),
        "tiles": tiles,
        "tile_encoding_version": TILE_ENCODING_VERSION,
        "assets": sorted(assets),
        "wavelength_limits_um": [wave["min_um"], wave["max_um"]],
        "warnings": [
            "Weekly mosaics combine exposures; week boundaries are not observation timestamps.",
            "Wavelength varies across the field; geometric alignment does not establish identical spectral coverage.",
            "Visual comparison only; no automated motion detection or scientific certification.",
            "Zodiacal-light backgrounds have not been subtracted.",
        ],
    }
    with connection.transaction():
        connection.execute(
            """INSERT INTO atlas_comparisons (id,atlas_version,freq,mosaic_a,mosaic_b,object_prefix,metadata)
                              VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (id) DO NOTHING""",
            (identity, version, wave["id"], a["id"], b["id"], prefix, Jsonb(metadata)),
        )
    logger.info(
        "Published weekly comparison %s, shared atlas coverage %.2f%%",
        identity,
        shared.mean() * 100,
    )


def run_atlas(config, connection, storage, directory, cache):
    atlas = config["atlas"]
    version = atlas_version(atlas)
    counts = {
        key: 0
        for key in (
            "discovered",
            "skipped",
            "assessed",
            "rejected",
            "published",
            "mosaics",
            "unsuitable_pairs",
            "deferred",
            "failed",
            "cache_hits",
            "cache_misses",
            "comparisons_ready",
            "weeks_complete",
            "weeks_pending",
            "snapshots",
            "snapshots_ready",
        )
    }
    with group_lock(connection, f"atlas/{version}"):
        # Freeze the discovery horizon across capped batches and interrupted attempts.
        refresh = connection.execute(
            "SELECT cutoff FROM atlas_refreshes WHERE id=%s AND finished_at IS NULL",
            (version,),
        ).fetchone()
        if refresh:
            atlas = {**atlas, "end": min(atlas["end"], refresh["cutoff"])}
        else:
            connection.execute(
                "INSERT INTO atlas_refreshes (id,cutoff) VALUES (%s,%s) ON CONFLICT(id) DO UPDATE SET cutoff=EXCLUDED.cutoff,finished_at=NULL",
                (version, atlas["end"]),
            )
        for table, metric in (
            ("atlas_snapshots", "snapshots_ready"),
            ("atlas_comparisons", "comparisons_ready"),
        ):
            counts[metric] = connection.execute(
                f"SELECT count(*) AS n FROM {table} WHERE atlas_version=%s", (version,)
            ).fetchone()["n"]
        for region in config["regions"]:
            connection.execute(
                """INSERT INTO atlas_bookmarks (id,name,position,display_order) VALUES (%s,%s,%s,%s)
                ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name,position=EXCLUDED.position,display_order=EXCLUDED.display_order""",
                (
                    region["id"],
                    region["name"],
                    Jsonb(
                        {
                            "ra": region["ra"],
                            "dec": region["dec"],
                            "fov": max(0.6, region["size_deg"] * 1.2),
                        }
                    ),
                    region["order"],
                ),
            )
        discovery_started = time.monotonic()
        products = {}
        try:
            for wave in atlas["wavelengths"]:
                for product in discover(atlas, wave):
                    products[(product["source_id"], product["processing_version"])] = (
                        product
                    )
        except Exception:
            # Partial discovery cannot certify a completed week.
            logger.exception("Atlas discovery failed")
            counts["failed"] += 1
            logger.info("Atlas summary: %s", json.dumps(counts, sort_keys=True))
            return counts
        products = sorted(
            products.values(),
            key=lambda row: (row["observed_at"], row["source_id"], row["revision"]),
        )
        logger.info(
            "Discovery completed in %.1fs: %s source revisions",
            time.monotonic() - discovery_started,
            len(products),
        )
        counts["discovered"] = len(products)
        known = {
            str(row["id"])
            for row in connection.execute(
                "SELECT id FROM atlas_sources WHERE atlas_version=%s", (version,)
            )
        }
        pending = [
            p
            for p in products
            if revision_id(version, p["source_id"], p["processing_version"])
            not in known
        ]
        if pending:
            logger.info(
                "Pending revisions: %s; oldest observation: %s",
                len(pending),
                pending[0]["observed_at"].isoformat(),
            )
        counts["skipped"] = len(products) - len(pending)
        counts["deferred"] = max(0, len(pending) - config["max_products"])
        selected = config.get("_selected", set())
        batch = []
        for product in pending:
            key = (product["source_id"], product["processing_version"])
            if key in selected or len(selected) < config["max_products"]:
                selected.add(key)
                batch.append(product)
        counts["deferred"] = len(pending) - len(batch)
        for product in batch:
            try:
                assess(
                    connection,
                    storage,
                    atlas,
                    version,
                    product,
                    directory,
                    cache,
                    counts,
                )
            except Exception:
                logger.exception("Atlas assessment failed for %s", product["source_id"])
                counts["failed"] += 1
        try:
            build_snapshots(
                connection, storage, atlas, version, products, directory, counts
            )
            if config.get("weekly", False):
                build_weeks(
                    connection, storage, atlas, version, products, directory, counts
                )
        except Exception:
            logger.exception("Atlas publication failed; previous products retained")
            counts["failed"] += 1
        counts["comparisons_ready"] = connection.execute(
            "SELECT count(*) AS n FROM atlas_comparisons WHERE atlas_version=%s",
            (version,),
        ).fetchone()["n"]
        if not counts["failed"] and not counts["deferred"]:
            connection.execute(
                "UPDATE atlas_refreshes SET finished_at=now() WHERE id=%s", (version,)
            )
    logger.info("Atlas summary: %s", json.dumps(counts, sort_keys=True))
    return counts
