"""Search one committed region generation in an independent, fenced product job."""

import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from uuid import UUID

from config import DETECTION_MAX_FRAMES
from database import finite_json, save_candidate_run
from detect_candidates import detect_region, detection_sources
from inspect_fits import shared_reads
from psycopg.types.json import Jsonb
from worker import HEAD_WORKERS, region_config, source_head, validate_inventory


def run_candidates(connection, storage, job, quota, directory):
    params = job["parameters"]
    request_id = str(UUID(params["request_id"]))
    generation = str(UUID(params["generation_id"]))
    parent = connection.execute(
        """SELECT q.parameters,q.region_id,g.inventory_fingerprint
        FROM atlas_region_generations g JOIN atlas_region_requests q ON q.id=g.request_id
        WHERE g.id=%s AND q.id=%s AND jsonb_array_length(g.snapshot_ids)>0""",
        (generation, request_id),
    ).fetchone()
    stored = job["inventory"]
    if (
        not parent
        or not stored
        or stored.get("fingerprint") != parent["inventory_fingerprint"]
    ):
        raise ValueError("The committed source inventory is unavailable")
    atlas = region_config(parent["parameters"], request_id)
    atlas["region_id"] = str(parent["region_id"])
    version = stored["version"]
    if not re.fullmatch(r"[a-f0-9]{24}", version):
        raise ValueError("Invalid generation storage version")
    products = [
        {**source, "observed_at": datetime.fromisoformat(source["observed_at"])}
        for source in stored["products"]
    ]
    validate_inventory(products)
    used = detection_sources(version, products)[:DETECTION_MAX_FRAMES]
    quota.stage("reading", {"discovered": len(used), "processed": 0})
    if used:
        quota.check()
        if len(used) == 1:
            etags = [source_head(used[0])]
        else:
            with ThreadPoolExecutor(max_workers=min(HEAD_WORKERS, len(used))) as pool:
                etags = list(pool.map(source_head, used))
        for source, etag in zip(used, etags, strict=True):
            if etag != source["etag"]:
                raise ValueError(
                    "Source FITS changed after the generation was published"
                )
    from contextlib import nullcontext

    buffer_ctx = quota.buffered() if hasattr(quota, "buffered") else nullcontext()
    with buffer_ctx, shared_reads():
        result = detect_region(
            atlas, version, products, directory, quota, storage=storage, previews=False
        )
    run = result["run"]
    quota.stage(
        "publishing",
        {"candidates": len(result["candidates"]), "processed": run["frame_count"]},
    )
    if run["status"] == "failed" or (
        run["status"] == "skipped" and run["summary"]["reason"] != "too_few_frames"
    ):
        from product_worker import finish

        finish(
            connection,
            quota.request_id,
            quota.token,
            "failed" if run["status"] == "failed" else "limited",
            run["summary"]["message"],
        )
        return
    with connection.transaction():
        quota.fence(connection)
        save_candidate_run(
            connection,
            run,
            result["candidates"],
            generation,
            product_id=quota.request_id,
        )
        manifest = {
            "kind": "candidates",
            "request_id": request_id,
            "generation_id": generation,
            "run_id": run["id"],
        }
        connection.execute(
            """UPDATE atlas_product_requests SET state='ready',result=%s,assets='[]'::jsonb,
            object_prefix=%s,error=NULL,lease_token=NULL,lease_expires_at=NULL,updated_at=now()
            WHERE id=%s AND lease_token=%s""",
            (
                Jsonb(finite_json(manifest)),
                f"products/{quota.request_id}/{quota.token}",
                quota.request_id,
                quota.token,
            ),
        )
