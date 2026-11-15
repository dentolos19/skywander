"""Cumulative daily maps with the newest valid source at each sky position."""

import logging
from datetime import datetime
from pathlib import Path
from typing import Any

import numpy as np
from align import make_output_wcs
from astropy.wcs import WCS
from atlas import ARRAYS, brightness_scale, read_arrays, revision_id, write_arrays
from hips import TILE_ENCODING_VERSION, coverage, export_hips
from psycopg import Connection
from psycopg.types.json import Jsonb
from publish import asset_prefix, download_reference, upload_file, upload_tile

SNAPSHOT_VERSION = 1
logger = logging.getLogger("run")


def update_latest(result: dict | None, part: dict, timestamp: float) -> dict:
    """Keep older valid pixels when the new exposure has a hole."""
    if result is None:
        result = {key: np.zeros_like(part[key]) for key in ARRAYS}
        for key in ("image", "wavelength", "bandwidth"):
            result[key][:] = np.nan
        result["observed_at"] = np.full(part["image"].shape, np.nan, dtype=np.float64)
    valid = (
        np.isfinite(part["image"]) & np.isfinite(part["weight"]) & (part["weight"] > 0)
    )
    newer = valid & (
        ~np.isfinite(result["observed_at"]) | (timestamp > result["observed_at"])
    )
    for key in ARRAYS:
        result[key][newer] = part[key][newer]
    result["observed_at"][newer] = timestamp
    return result


def build_snapshots(
    connection: Connection[dict[str, Any]],
    storage: Any,
    atlas: dict,
    version: str,
    products: list[dict],
    directory: Path,
    counts: dict,
) -> None:
    rows = connection.execute(
        "SELECT id,source_id,processing_version,observed_at,metadata - 'fits_headers' - 'source_metadata' AS metadata FROM atlas_sources WHERE atlas_version=%s",
        (version,),
    ).fetchall()
    if atlas.get("request_id"):
        inventory = {
            revision_id(version, product["source_id"], product["processing_version"])
            for product in products
        }
        rows = [row for row in rows if str(row["id"]) in inventory]
    known = {str(row["id"]) for row in rows}
    pending = [
        p["observed_at"]
        for p in products
        if revision_id(version, p["source_id"], p["processing_version"]) not in known
    ]
    # Do not publish a day while a discovered source from that day or earlier is unassessed.
    boundary = min(pending).date() if pending else datetime.max.date()
    dates = sorted(
        {
            row["observed_at"].date()
            for row in rows
            if row["observed_at"].date() < boundary
        }
    )
    existing_rows = {
        str(row["id"]): row
        for row in connection.execute(
            "SELECT id,object_prefix,metadata FROM atlas_snapshots WHERE atlas_version=%s",
            (version,),
        )
    }
    wcs, _ = make_output_wcs(atlas)
    for wave in atlas["wavelengths"]:
        preferred = {}
        for row in rows:
            if not atlas["start"] <= row["observed_at"] < atlas["end"]:
                continue
            if row["metadata"]["groups"][wave["id"]]["status"] != "accepted":
                continue
            previous = preferred.get(row["source_id"])
            if (
                previous is None
                or row["metadata"]["revision"] > previous["metadata"]["revision"]
            ):
                preferred[row["source_id"]] = row
        sources = sorted(
            preferred.values(), key=lambda row: (row["observed_at"], row["source_id"])
        )
        ranges = [
            row["metadata"]["groups"][wave["id"]].get("display_range")
            for row in sources
        ]
        scale = None
        if ranges and all(value is not None for value in ranges):
            scale = [
                min(value[0] for value in ranges),
                max(value[1] for value in ranges),
            ]
            if scale[1] <= scale[0]:
                scale[1] = scale[0] + 1
        plans = []
        for day in dates:
            inputs = [row for row in sources if row["observed_at"].date() <= day]
            if not inputs or inputs[-1]["observed_at"].date() != day:
                continue
            identity = revision_id(
                "latest",
                SNAPSHOT_VERSION,
                TILE_ENCODING_VERSION,
                version,
                wave["id"],
                [str(row["id"]) for row in inputs],
            )
            existing = existing_rows.get(identity)
            plans.append((identity, inputs, existing))
        result = None
        applied = set()
        previous = None
        for identity, inputs, existing in plans:
            if existing:
                previous = existing
                continue
            if result is None and previous:
                path = directory / "previous-snapshot.fits"
                download_reference(
                    storage, f"{previous['object_prefix']}/aligned.fits", path
                )
                result = read_arrays(path)
                from astropy.io import fits

                with fits.open(path, memmap=False) as hdul:
                    result["observed_at"] = hdul["OBSERVED_AT"].data.copy()
                applied = set(previous["metadata"]["input_revisions"])
            for row in inputs:
                if str(row["id"]) in applied:
                    continue
                path = directory / "snapshot-input.fits"
                download_reference(
                    storage, row["metadata"]["groups"][wave["id"]]["key"], path
                )
                result = update_latest(
                    result, read_arrays(path), row["observed_at"].timestamp()
                )
                applied.add(str(row["id"]))
            if result is None:
                continue
            publish_snapshot(
                connection,
                storage,
                atlas,
                version,
                wave,
                identity,
                inputs,
                result,
                wcs,
                directory,
                scale,
            )
            counts["snapshots"] += 1
            logger.info(
                "Published snapshot %s/%s through %s",
                identity,
                wave["id"],
                inputs[-1]["observed_at"],
            )
    counts["snapshots_ready"] = connection.execute(
        "SELECT count(*) AS n FROM atlas_snapshots WHERE atlas_version=%s", (version,)
    ).fetchall()[0]["n"]


def publish_snapshot(
    connection: Connection[dict[str, Any]],
    storage: Any,
    atlas: dict,
    version: str,
    wave: dict,
    identity: str,
    inputs: list[dict],
    arrays: dict,
    wcs: WCS,
    directory: Path,
    scale: list[float] | None = None,
) -> None:
    mask = np.isfinite(arrays["image"]) & (arrays["weight"] > 0)
    if atlas.get("request_id"):
        baseline = connection.execute(
            """SELECT metadata FROM atlas_snapshots s WHERE freq=%s AND (
              atlas_version=%s OR (metadata->'geometry'->>'parent_id'=%s AND EXISTS (
                SELECT 1 FROM atlas_region_generations g WHERE g.snapshot_ids ? s.id::text
              ))) ORDER BY created_at,id LIMIT 1""",
            (wave["id"], version, atlas["id"]),
        ).fetchone()
    else:
        baseline = connection.execute(
            "SELECT metadata FROM atlas_snapshots WHERE freq=%s AND (atlas_version=%s OR metadata->'geometry'->>'parent_id'=%s) ORDER BY created_at,id LIMIT 1",
            (wave["id"], version, atlas.get("parent_id", atlas["id"])),
        ).fetchone()
    scale = scale or (
        baseline["metadata"]["brightness_scale"]
        if baseline
        else brightness_scale([arrays["image"][mask]])
    )
    root = directory / identity
    root.mkdir(parents=True, exist_ok=True)
    aligned = root / "aligned.fits"
    write_arrays(aligned, arrays, wcs)
    paths, tiles = export_hips(arrays["image"], mask, wcs, scale, root, identity)
    files = [aligned, *paths["a"]]
    storage_root = asset_prefix(atlas, version)
    prefix = f"{storage_root}/snapshots/{identity}"
    asset_keys = {}
    for path in files:
        relative = path.relative_to(root).as_posix()
        if path.suffix == ".png":
            asset_keys[relative] = upload_tile(storage, path, storage_root)
        else:
            upload_file(storage, path, f"{prefix}/{relative}")
    metadata = {
        "cutoff_at": inputs[-1]["observed_at"].isoformat(),
        "first_observed_at": inputs[0]["observed_at"].isoformat(),
        "input_count": len(inputs),
        "input_revisions": [str(row["id"]) for row in inputs],
        "observations": [
            {
                "source_id": row["source_id"],
                "processing_version": row["processing_version"],
                "observed_at": row["observed_at"].isoformat(),
            }
            for row in inputs
        ],
        "brightness_scale": scale,
        "coverage": coverage(mask, wcs),
        "tiles": tiles,
        "wavelength_limits_um": [wave["min_um"], wave["max_um"]],
        "wavelength_range_um": [
            float(np.nanmin(arrays["wavelength"])),
            float(np.nanmax(arrays["wavelength"])),
        ],
        "bandwidth_range_um": [
            float(np.nanmin(arrays["bandwidth"])),
            float(np.nanmax(arrays["bandwidth"])),
        ],
        "cell_product": bool(atlas.get("parent_id")),
        "geometry": {
            **{
                key: atlas[key]
                for key in ("id", "ra", "dec", "size_deg", "pixel_scale_arcsec")
            },
            "parent_id": atlas.get("parent_id", atlas["id"]),
        },
        "warnings": [
            "Pixels come from different observation times, each using the newest valid source up to the cutoff.",
            "Unobserved pixels remain transparent. Wavelength varies across the field. This visualization does not detect motion.",
            "Every timeline date uses the same selected wavelength limits. Broader ranges mix wavelengths; actual per-pixel wavelengths can differ between dates.",
        ],
        "assets": sorted(path.relative_to(root).as_posix() for path in files),
        "asset_keys": asset_keys,
    }
    if atlas.get("request_id"):
        metadata["region_request_id"] = atlas["request_id"]
    with connection.transaction():
        if atlas.get("fence"):
            atlas["fence"](connection)
        connection.execute(
            "INSERT INTO atlas_snapshots (id,atlas_version,freq,cutoff_at,object_prefix,metadata) VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT (id) DO NOTHING",
            (
                identity,
                version,
                wave["id"],
                inputs[-1]["observed_at"],
                prefix,
                Jsonb(metadata),
            ),
        )
