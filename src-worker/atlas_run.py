"""Assess and cache one source observation for a requested region."""

import json
import logging

import numpy as np
from align import Rejected
from atlas import fragment, prepare_source, revision_id, write_arrays
from cache import fetch_cached_fits
from discover import json_value
from inspect_fits import fetch_fits
from psycopg.types.json import Jsonb
from publish import asset_prefix, upload_file

logger = logging.getLogger(__name__)


def assess(
    connection,
    storage,
    atlas,
    version,
    product,
    directory,
    cache,
    counts,
    *,
    fence=None,
    progress=None,
):
    identity = revision_id(version, product["source_id"], product["processing_version"])
    prefix = asset_prefix(atlas, version)
    path = directory / "source.fits"
    groups = {}
    try:
        hit = fetch_cached_fits(product, path, atlas, cache, fetch_fits)
        counts["cache_hits" if hit else "cache_misses"] += 1
        if progress:
            progress()
        source = prepare_source(path, atlas)
        if source["observed_at"].date() != product["observed_at"].date():
            raise Rejected("Indexed metadata and FITS observation days disagree")
        observed_at = source["observed_at"]
        for wave in atlas["wavelengths"]:
            try:
                arrays = fragment(source, wave)
                fragment_path = directory / "fragment.fits"
                write_arrays(fragment_path, arrays, source["target"])
                key = f"{prefix}/sources/{identity}/{wave['id']}/fragment.fits"
                upload_file(storage, fragment_path, key)
                groups[wave["id"]] = {
                    "status": "accepted",
                    "key": key,
                    "valid_pixels": int(arrays["count"].sum()),
                    "display_range": np.percentile(
                        arrays["image"][np.isfinite(arrays["image"])], [1, 99]
                    ).tolist(),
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
            key = f"{prefix}/sources/{identity}/source.fits"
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
        if fence:
            fence(connection)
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
