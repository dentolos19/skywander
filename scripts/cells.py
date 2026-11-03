"""Bounded atlas cells and immutable multi-layer snapshot manifests."""

import base64
import copy
import hashlib
import json

import numpy as np
from align import make_output_wcs
from astropy.wcs import WCS
from atlas import atlas_version, revision_id
from atlas_run import run_atlas
from database import group_lock
from inspect_fits import shared_reads
from psycopg.types.json import Jsonb


def cell_definitions(atlas):
    cells = [
        {"id": atlas["id"], "ra": atlas["ra"], "dec": atlas["dec"]},
        *atlas.get("cells", []),
    ]
    for cell in cells:
        for wave in atlas["wavelengths"]:
            yield {
                **copy.deepcopy(atlas),
                **cell,
                "parent_id": atlas["id"],
                "wavelengths": [copy.deepcopy(wave)],
            }


def combined_coverage(rows, atlas):
    geometry = {**atlas, "size_deg": min(170, atlas["size_deg"] * (2 * len(rows) + 1))}
    target, shape = make_output_wcs(geometry)
    y, x = np.indices((128, 128))
    ra, dec = target.all_pix2world(
        (x + 0.5) * shape[1] / 128 - 0.5, (y + 0.5) * shape[0] / 128 - 0.5, 0
    )
    mask = np.zeros((128, 128), dtype=np.uint8)
    polygons = []
    for row in rows:
        coverage = row["metadata"]["coverage"]
        wcs = WCS(naxis=2)
        for key in ("crpix", "crval", "cdelt"):
            setattr(wcs.wcs, key, coverage[key])
        wcs.wcs.ctype = ["RA---TAN", "DEC--TAN"]
        sx, sy = wcs.all_world2pix(ra, dec, 0)
        size = coverage["mask_size"]
        sx = (sx + 0.5) / coverage["shape"][1] * size
        sy = (sy + 0.5) / coverage["shape"][0] * size
        valid = (
            np.isfinite(sx)
            & np.isfinite(sy)
            & (sx >= 0)
            & (sx < size)
            & (sy >= 0)
            & (sy < size)
        )
        pixels = np.frombuffer(
            base64.b64decode(coverage["mask"]), dtype=np.uint8
        ).reshape(size, size)
        mask[valid] = np.maximum(
            mask[valid], pixels[sy[valid].astype(int), sx[valid].astype(int)]
        )
        polygons.extend(coverage["polygons"])
    return {
        "polygons": polygons,
        "mask": base64.b64encode(mask.tobytes()).decode(),
        "mask_size": 128,
        "shape": list(shape),
        "crpix": target.wcs.crpix.tolist(),
        "crval": target.wcs.crval.tolist(),
        "cdelt": target.wcs.cdelt.tolist(),
        "atlas_fraction": float(mask.mean() / 255),
    }


def run_cells(config, connection, storage, directory, cache):
    atlas = config["atlas"]
    if not atlas.get("cells"):
        return run_atlas(config, connection, storage, directory, cache)
    definitions = list(cell_definitions(atlas))
    versions = [atlas_version(cell) for cell in definitions]
    version = hashlib.sha256(json.dumps(versions).encode()).hexdigest()[:24]
    total, selected = {}, set()
    with shared_reads(), group_lock(connection, f"cells/{version}"):
        for cell in definitions:
            work = directory / atlas_version(cell)
            work.mkdir(exist_ok=True)
            counts = run_atlas(
                {**config, "atlas": cell, "_selected": selected},
                connection,
                storage,
                work,
                cache,
            )
            for key, value in counts.items():
                total[key] = total.get(key, 0) + value
        total["snapshots_ready"] = connection.execute(
            "SELECT count(*) AS n FROM atlas_snapshots WHERE atlas_version=%s",
            (version,),
        ).fetchone()["n"]
        if total["failed"] or total["deferred"]:
            return total
        rows = connection.execute(
            "SELECT id,freq,cutoff_at,atlas_version,metadata FROM atlas_snapshots WHERE atlas_version=ANY(%s) ORDER BY cutoff_at,id",
            (versions,),
        ).fetchall()
        for wave in atlas["wavelengths"]:
            available = [row for row in rows if row["freq"] == wave["id"]]
            for cutoff in sorted({row["cutoff_at"].date() for row in available}):
                latest = {}
                for row in available:
                    if row["cutoff_at"].date() <= cutoff:
                        latest[row["atlas_version"]] = row
                parts = sorted(latest.values(), key=lambda row: row["atlas_version"])
                identity = revision_id(
                    "cells", version, [str(row["id"]) for row in parts]
                )
                metadata = copy.deepcopy(parts[0]["metadata"])
                observations = {
                    json.dumps(observation, sort_keys=True): observation
                    for row in parts
                    for observation in row["metadata"]["observations"]
                }
                metadata.update(
                    {
                        "cell_product": False,
                        "cell_snapshots": [str(row["id"]) for row in parts],
                        "coverage": combined_coverage(parts, atlas),
                        "observations": list(observations.values()),
                        "input_count": len(observations),
                        "assets": [],
                        "tiles": {
                            str(order): sorted(
                                {
                                    pixel
                                    for row in parts
                                    for pixel in row["metadata"]["tiles"].get(
                                        str(order), []
                                    )
                                }
                            )
                            for order in range(3, 7)
                        },
                        "cutoff_at": max(row["metadata"]["cutoff_at"] for row in parts),
                        "first_observed_at": min(
                            row["metadata"]["first_observed_at"] for row in parts
                        ),
                        "wavelength_range_um": [
                            min(
                                row["metadata"]["wavelength_range_um"][0]
                                for row in parts
                            ),
                            max(
                                row["metadata"]["wavelength_range_um"][1]
                                for row in parts
                            ),
                        ],
                        "bandwidth_range_um": [
                            min(
                                row["metadata"]["bandwidth_range_um"][0]
                                for row in parts
                            ),
                            max(
                                row["metadata"]["bandwidth_range_um"][1]
                                for row in parts
                            ),
                        ],
                    }
                )
                connection.execute(
                    "INSERT INTO atlas_snapshots (id,atlas_version,freq,cutoff_at,object_prefix,metadata) VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT(id) DO NOTHING",
                    (
                        identity,
                        version,
                        wave["id"],
                        max(row["cutoff_at"] for row in parts),
                        f"{version}/snapshots/{identity}",
                        Jsonb(metadata),
                    ),
                )
    total["snapshots_ready"] = connection.execute(
        "SELECT count(*) AS n FROM atlas_snapshots WHERE atlas_version=%s", (version,)
    ).fetchone()["n"]
    return total
