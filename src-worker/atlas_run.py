"""Assess and cache one source observation for a requested region."""

import contextvars
import json
import logging
import shutil
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from align import Rejected
from atlas import fragment, prepare_source, revision_id, write_arrays
from cache import fetch_cached_fits
from discover import json_value
from inspect_fits import fetch_fits
from psycopg.types.json import Jsonb
from publish import asset_prefix, upload_file

logger = logging.getLogger(__name__)


def local_fragment_path(directory, identity, wave_id):
    return directory / "fragments" / f"{identity}-{wave_id}.fits"


def prepare_assessment(
    storage,
    atlas,
    version,
    product,
    directory,
    cache,
    *,
    progress=None,
):
    identity = revision_id(version, product["source_id"], product["processing_version"])
    prefix = asset_prefix(atlas, version)
    work = directory / "work" / identity
    work.mkdir(parents=True, exist_ok=True)
    path = work / "source.fits"
    groups = {}
    hit = False
    uploads = []
    try:
        try:
            hit = fetch_cached_fits(product, path, atlas, cache, fetch_fits)
            if progress:
                progress()
            source = prepare_source(path, atlas)
            if source["observed_at"].date() != product["observed_at"].date():
                raise Rejected("Indexed metadata and FITS observation days disagree")
            observed_at = source["observed_at"]
            for wave in atlas["wavelengths"]:
                try:
                    arrays = fragment(source, wave)
                    fragment_path = local_fragment_path(directory, identity, wave["id"])
                    fragment_path.parent.mkdir(parents=True, exist_ok=True)
                    part_path = work / f"fragment-{wave['id']}.fits"
                    write_arrays(part_path, arrays, source["target"])
                    part_path.replace(fragment_path)
                    key = f"{prefix}/sources/{identity}/{wave['id']}/fragment.fits"
                    uploads.append((fragment_path, key))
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
                uploads.append((path, key))
                metadata["source_key"] = key
            if len(uploads) > 1:
                with ThreadPoolExecutor(max_workers=min(4, len(uploads))) as pool:
                    futures = [
                        pool.submit(
                            contextvars.copy_context().run,
                            upload_file,
                            storage,
                            file_path,
                            key,
                        )
                        for file_path, key in uploads
                    ]
                    for future in futures:
                        future.result()
            elif uploads:
                upload_file(storage, uploads[0][0], uploads[0][1])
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
    finally:
        shutil.rmtree(work, ignore_errors=True)
    return identity, observed_at, metadata, hit


def record_assessment(
    connection,
    version,
    product,
    identity,
    observed_at,
    metadata,
    hit,
    counts,
    *,
    fence=None,
):
    counts["cache_hits" if hit else "cache_misses"] += 1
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
    identity, observed_at, metadata, hit = prepare_assessment(
        storage, atlas, version, product, directory, cache, progress=progress
    )
    record_assessment(
        connection,
        version,
        product,
        identity,
        observed_at,
        metadata,
        hit,
        counts,
        fence=fence,
    )
