"""Bounded on-demand SPHEREx processing for the Cloudflare container."""

import argparse
import contextvars
import hashlib
import json
import logging
import math
import os
import signal
import socketserver
import ssl
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import UTC, date, datetime, timedelta
from datetime import time as day_time
from pathlib import Path
from typing import Any, cast
from urllib.parse import quote, urlparse
from uuid import uuid4

import truststore

truststore.inject_into_ssl()

import requests
from config import (
    DETECTION_TIME_LIMIT,
    DETECTION_TIME_RESERVE,
    DETECTION_VERSION,
    PIPELINE_VERSION,
    RANKER_DEFAULT,
    wavelength_limits,
)
from database import NOW, DataError, at, connect
from region_budget import (
    SOURCE_LIMIT,
    TIME_LIMIT,
    Budget,
    LeaseLost,
    WorkLimit,
    limit_work,
)
from requests.adapters import HTTPAdapter
from serving import JsonHandler

logger = logging.getLogger("worker")
ACTIVE = ("discovering", "reading", "processing", "publishing")
VERSION_ERROR = "This request uses a different processing version. Choose Regions → New Region → Load Region to create a new request."
HEAD_WORKERS = 12
SOURCE_WORKERS = 4
STAGE_THROTTLE_SECONDS = 2.0
_head_local = threading.local()


def _head_session() -> requests.Session:
    ca_bundle = os.environ.get("REQUESTS_CA_BUNDLE")
    session = getattr(_head_local, "session", None)
    if session is None or getattr(_head_local, "ca_bundle", None) != ca_bundle:
        if session is not None:
            session.close()
        session = requests.Session()
        adapter = HTTPAdapter(pool_connections=16, pool_maxsize=16)
        session.mount("https://", adapter)
        session.mount("http://", adapter)
        _head_local.session = session
        _head_local.ca_bundle = ca_bundle
    return session


class ProcessingVersionMismatch(ValueError):
    """A request or checkpoint cannot be resumed with this worker."""


def configure_ca(
    provider_ca=Path("/etc/cloudflare/certs/cloudflare-containers-ca.crt"),
):
    """Add runtime proxy CAs without disabling certificate verification."""
    certificates = [
        provider_ca.read_bytes() if provider_ca.is_file() else b"",
        os.environ.get("ATLAS_DEV_CA_PEM", "").encode(),
    ]
    if not any(certificates):
        return
    paths = ssl.get_default_verify_paths()
    sources = [paths.openssl_cafile, paths.cafile]
    sources.extend(
        os.environ.get(name)
        for name in ("SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "AWS_CA_BUNDLE")
    )
    bundle = b""
    for source in dict.fromkeys(source for source in sources if source):
        bundle += Path(source).read_bytes() + b"\n"
    if not bundle:
        raise RuntimeError("A system certificate bundle is required")
    for certificate in certificates:
        if certificate and certificate not in bundle:
            bundle += certificate + b"\n"
    directory = Path(".tmp")
    directory.mkdir(exist_ok=True)
    destination = (directory / f"region-ca-{os.getpid()}.pem").resolve()
    destination.write_bytes(bundle)
    for name in ("SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "AWS_CA_BUNDLE"):
        os.environ[name] = str(destination)


def region_config(parameters, request_id):
    """Validate persisted parameters before using them for network or storage paths."""
    if parameters.get("processing_version") != PIPELINE_VERSION:
        raise ProcessingVersionMismatch(VERSION_ERROR)
    ra = parameters["ra"]
    dec = parameters["dec"]
    size = parameters["size_deg"]
    pixel = parameters["pixel_scale_arcsec"]
    if any(
        type(value) not in (int, float) or not math.isfinite(value)
        for value in (ra, dec, size, pixel)
    ):
        raise ValueError("Invalid region geometry")
    if not (0 <= ra < 360 and -90 <= dec <= 90 and 0.05 <= size <= 1 and pixel == 6.2):
        raise ValueError("Region geometry is outside the supported range")
    start, end = (
        date.fromisoformat(parameters["start_date"]),
        date.fromisoformat(parameters["end_date"]),
    )
    if end < start or (end - start).days >= 31:
        raise ValueError("Region date range is outside the supported range")
    freq = parameters["freq"]
    if parameters["collection"] != "spherex_dr1_qr3":
        raise ValueError("Unsupported SPHEREx collection or wavelength")
    low, high = wavelength_limits(freq)
    return {
        "id": str(request_id),
        "request_id": str(request_id),
        "name": "Requested Region",
        "ra": ra,
        "dec": dec,
        "size_deg": size,
        "pixel_scale_arcsec": pixel,
        "collection": "spherex_dr1_qr3",
        "start": datetime.combine(start, day_time.min, UTC),
        "end": datetime.combine(end + timedelta(days=1), day_time.min, UTC),
        "wavelengths": [{"id": freq, "min_um": low, "max_um": high}],
        "_request_limit": SOURCE_LIMIT,
    }


def source_head(product):
    from inspect_fits import MAX_FITS_BYTES, cloud_location

    uri = cloud_location(
        product["source_metadata"].get("cloud_access"), product["source_url"]
    )
    key = uri.removeprefix("s3://nasa-irsa-spherex/")
    url = f"https://nasa-irsa-spherex.s3.us-east-1.amazonaws.com/{quote(key, safe='/')}"
    with _head_session().head(url, timeout=(15, 30), allow_redirects=False) as response:
        response.raise_for_status()
        if 300 <= response.status_code < 400:
            raise ValueError("Unexpected source redirect")
        etag = response.headers.get("ETag")
        size = int(response.headers.get("Content-Length", "0"))
    if not etag or len(etag) > 256 or not 0 < size <= MAX_FITS_BYTES:
        raise ValueError("Source object has invalid size or revision")
    return etag


def fetch_etags(products, quota):
    if not products:
        return []
    quota.check()
    if len(products) == 1:
        return [source_head(products[0])]
    with ThreadPoolExecutor(max_workers=min(HEAD_WORKERS, len(products))) as pool:
        futures = [pool.submit(source_head, product) for product in products]
        etags = []
        last_check = time.monotonic()
        for future in futures:
            if time.monotonic() - last_check >= STAGE_THROTTLE_SECONDS:
                quota.check()
                last_check = time.monotonic()
            etags.append(future.result())
        return etags


def validate_inventory(products):
    from inspect_fits import cloud_location

    identities = {}
    for product in products:
        identity = (product["source_id"], product["processing_version"])
        uri = cloud_location(
            product["source_metadata"].get("cloud_access"), product["source_url"]
        )
        signature = (uri, product.get("etag"))
        if identity in identities and identities[identity] != signature:
            raise ValueError("Conflicting FITS sources share an observation identity")
        identities[identity] = signature


def inventory_counts(products):
    return {
        "discovered": len(products),
        "index_partial": int(
            any(
                product["source_metadata"].get("index_complete") is False
                for product in products
            )
        ),
    }


def prepare_inventory(connection, job, atlas, quota):
    from discover import discover, json_value
    from inspect_fits import cloud_location

    stored = job["inventory"]
    if stored is not None:
        if stored.get("processing_version") != PIPELINE_VERSION:
            raise ProcessingVersionMismatch(VERSION_ERROR)
        products = stored["products"]
        for product in products:
            product["observed_at"] = datetime.fromisoformat(product["observed_at"])
        validate_inventory(products)
        return products, stored["fingerprint"], stored["version"]
    quota.stage("discovering")
    # Every explicit refresh obtains the current published S3 metadata catalog.
    found: dict[tuple[str, str], dict[str, Any]] = {}
    for product in discover(
        {**atlas, "collection": "spherex_dr1_qr3"}, atlas["wavelengths"][0]
    ):
        uri = cloud_location(
            product["source_metadata"].get("cloud_access"), product["source_url"]
        )
        collection = "spherex_" + urlparse(uri).path.lstrip("/").split("/", 1)[0]
        key = (uri, product["processing_version"])
        if key not in found:
            found[key] = {**product, "collections": [], "collection_metadata": {}}
        if collection not in found[key]["collections"]:
            found[key]["collections"].append(collection)
        found[key]["collection_metadata"][collection] = product["source_metadata"]
        if len(found) > SOURCE_LIMIT:
            raise WorkLimit("observations")
    products = sorted(
        found.values(),
        key=lambda product: (
            product["observed_at"],
            product["source_id"],
            product["revision"],
        ),
    )
    validate_inventory(products)
    for product, etag in zip(products, fetch_etags(products, quota), strict=True):
        indexed = product["source_metadata"].get("index_etag")
        if indexed and indexed != etag:
            raise ValueError(
                "Source object changed after indexing; refresh the observation index"
            )
        product["etag"] = etag
    identity = [
        [
            p["source_id"],
            p["processing_version"],
            p["etag"],
            p["observed_at"].isoformat(),
            p["collection_metadata"],
        ]
        for p in products
    ]
    fingerprint = hashlib.sha256(
        json.dumps(identity, sort_keys=True).encode()
    ).hexdigest()
    version = hashlib.sha256(
        f"{job['request_hash']}/{fingerprint}".encode()
    ).hexdigest()[:24]
    inventory = {
        "products": json_value(products),
        "fingerprint": fingerprint,
        "version": version,
        "processing_version": PIPELINE_VERSION,
    }
    quota.stage("reading", inventory_counts(products), inventory)
    return products, fingerprint, version


def source_evidence(connection, version, products, wave):
    rows = {
        (row["source_id"], row["processing_version"]): row
        for row in connection.execute(
            "SELECT source_id,processing_version,observed_at,metadata FROM atlas_sources WHERE atlas_version=?",
            (version,),
        )
    }
    evidence = []
    for product in products:
        row = rows[(product["source_id"], product["processing_version"])]
        group = row["metadata"]["groups"][wave]
        evidence.append(
            {
                "source_id": product["source_id"],
                "processing_version": product["processing_version"],
                "observed_at": row["observed_at"].isoformat(),
                "detector": product["detector"],
                "collections": product.get("collections", ["spherex_qr3"]),
                "source_url": product["source_url"],
                "footprint": product["source_metadata"].get("s_region"),
                "status": group["status"],
                "reason": group.get("reason"),
            }
        )
    return evidence


def publish_generation(
    connection,
    quota,
    request_id,
    token,
    fingerprint,
    evidence,
    snapshots,
    discovered,
    detection=None,
    inventory=None,
):
    generation = str(uuid4())
    error = (
        None
        if snapshots
        else (
            "No observations were found for this region and date range."
            if not discovered
            else "No observations had usable pixels at this wavelength."
        )
    )
    from database import SqlError, failed_run, merge, queue_candidate_run

    counts, counts_params = merge(
        "counts",
        {
            "discovered": discovered,
            "processed": discovered,
            "snapshots": len(snapshots),
        },
    )

    def publish(candidate_error: Exception | None = None):
        with connection.batch() as batch:
            quota.fence(batch)
            batch.execute(
                """INSERT INTO atlas_region_generations
                (id,request_id,snapshot_ids,inventory_fingerprint,evidence,inventory)
                VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING""",
                (generation, request_id, snapshots, fingerprint, evidence, inventory),
            )
            if detection:
                if candidate_error is None:
                    queue_candidate_run(
                        batch, detection["run"], detection["candidates"], generation
                    )
                else:
                    batch.execute(
                        *failed_run(detection["run"], generation, candidate_error)
                    )
            batch.execute(
                f"""UPDATE atlas_region_requests SET state=?,
                published_generation_id=CASE WHEN NOT ? AND EXISTS (
                  SELECT 1 FROM atlas_region_generations previous
                  WHERE previous.id=atlas_region_requests.published_generation_id
                  AND json_array_length(previous.snapshot_ids)>0
                ) THEN published_generation_id ELSE ? END,
                counts={counts},error=?,lease_token=NULL,lease_expires_at=NULL,updated_at={NOW}
                WHERE id=? AND lease_token=?""",
                (
                    "ready" if snapshots else "empty",
                    bool(snapshots),
                    generation,
                    *counts_params,
                    error,
                    request_id,
                    token,
                ),
            )

    try:
        publish()
    except SqlError as failure:
        # Candidates that cannot be stored must not block the imagery: publish again with a failed run instead.
        if not detection:
            raise
        logger.warning(
            "Candidates for request %s could not be stored: %s", request_id, failure
        )
        publish(failure)


def execute(request_id, token):
    from contextlib import nullcontext

    from atlas import revision_id
    from atlas_run import prepare_assessment, record_assessment
    from database import lease
    from inspect_fits import shared_reads
    from publish import storage_client
    from snapshots import build_snapshots

    with connect() as connection, connect() as ledger:
        quota = Budget(ledger, request_id, token)
        try:
            quota.check()
            job = connection.execute(
                "SELECT * FROM atlas_region_requests WHERE id=? AND lease_token=?",
                (request_id, token),
            ).fetchone()
            if not job:
                raise LeaseLost("Request lease expired")
            atlas = region_config(job["parameters"], request_id)
            atlas["region_id"] = str(job["region_id"])
            buffer_ctx = (
                quota.buffered() if hasattr(quota, "buffered") else nullcontext()
            )
            with limit_work(quota), buffer_ctx:
                products, fingerprint, version = prepare_inventory(
                    connection, job, atlas, quota
                )
                from discover import json_value

                frozen = {
                    "products": json_value(products),
                    "fingerprint": fingerprint,
                    "version": version,
                    "processing_version": PIPELINE_VERSION,
                }
                if job["inventory"] is not None:
                    quota.stage("reading", inventory_counts(products))
                if not products:
                    quota.stage("publishing", {"discovered": 0, "processed": 0})
                    publish_generation(
                        connection,
                        quota,
                        request_id,
                        token,
                        fingerprint,
                        [],
                        [],
                        0,
                        inventory=frozen,
                    )
                    return 0
                atlas["fence"] = quota.fence
                counts = {
                    "assessed": 0,
                    "rejected": 0,
                    "cache_hits": 0,
                    "cache_misses": 0,
                    "snapshots": 0,
                }
                cache = Path(".tmp/atlas-cache")
                Path(".tmp").mkdir(exist_ok=True)
                with tempfile.TemporaryDirectory(
                    prefix="region-", dir=".tmp"
                ) as temporary:
                    directory = Path(temporary)
                    storage = storage_client()
                    with lease(connection, f"atlas/{version}"), shared_reads():
                        known = {
                            str(row["id"])
                            for row in connection.execute(
                                "SELECT id FROM atlas_sources WHERE atlas_version=?",
                                (version,),
                            )
                        }
                        pending = [
                            product
                            for product in products
                            if revision_id(
                                version,
                                product["source_id"],
                                product["processing_version"],
                            )
                            not in known
                        ]
                        processed = len(products) - len(pending)
                        if pending:
                            quota.stage(
                                "reading",
                                {"processed": processed, "discovered": len(products)},
                            )
                            if job["inventory"] is not None:
                                for product, etag in zip(
                                    pending, fetch_etags(pending, quota), strict=True
                                ):
                                    if etag != product["etag"]:
                                        raise ValueError(
                                            "Source FITS changed after discovery"
                                        )
                            workers = min(SOURCE_WORKERS, len(pending))
                            last_stage = time.monotonic()
                            if workers == 1:
                                for product in pending:
                                    quota.check()
                                    identity, observed_at, metadata, hit = (
                                        prepare_assessment(
                                            storage,
                                            atlas,
                                            version,
                                            product,
                                            directory,
                                            cache,
                                        )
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
                                        fence=quota.fence,
                                    )
                                    processed += 1
                                    now = time.monotonic()
                                    if (
                                        processed == len(products)
                                        or now - last_stage >= STAGE_THROTTLE_SECONDS
                                    ):
                                        quota.stage(
                                            "processing",
                                            {
                                                "processed": processed,
                                                "discovered": len(products),
                                            },
                                        )
                                        last_stage = now
                            else:
                                iterator = iter(pending)
                                in_flight: dict[Any, dict[str, Any]] = {}
                                with ThreadPoolExecutor(max_workers=workers) as pool:
                                    for _ in range(workers):
                                        nxt = next(iterator, None)
                                        if nxt is None:
                                            break
                                        fut = pool.submit(
                                            contextvars.copy_context().run,
                                            prepare_assessment,
                                            storage,
                                            atlas,
                                            version,
                                            nxt,
                                            directory,
                                            cache,
                                        )
                                        in_flight[fut] = nxt
                                    try:
                                        while in_flight:
                                            done = next(as_completed(in_flight))
                                            product = in_flight.pop(done)
                                            identity, observed_at, metadata, hit = (
                                                done.result()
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
                                                fence=quota.fence,
                                            )
                                            processed += 1
                                            now = time.monotonic()
                                            if (
                                                processed == len(products)
                                                or now - last_stage
                                                >= STAGE_THROTTLE_SECONDS
                                            ):
                                                quota.stage(
                                                    "processing",
                                                    {
                                                        "processed": processed,
                                                        "discovered": len(products),
                                                    },
                                                )
                                                last_stage = now
                                            nxt = next(iterator, None)
                                            if nxt is not None:
                                                fut = pool.submit(
                                                    contextvars.copy_context().run,
                                                    prepare_assessment,
                                                    storage,
                                                    atlas,
                                                    version,
                                                    nxt,
                                                    directory,
                                                    cache,
                                                )
                                                in_flight[fut] = nxt
                                    except BaseException:
                                        for fut in in_flight:
                                            fut.cancel()
                                        raise
                        quota.stage(
                            "publishing",
                            {"processed": len(products), "discovered": len(products)},
                        )
                        build_snapshots(
                            connection,
                            storage,
                            atlas,
                            version,
                            products,
                            directory,
                            counts,
                        )
                        if hasattr(quota, "flush"):
                            quota.flush()
                        rows = connection.execute(
                            "SELECT id FROM atlas_snapshots WHERE atlas_version=? ORDER BY cutoff_at,id",
                            (version,),
                        ).fetchall()
                        snapshots = [str(row["id"]) for row in rows]
                        evidence = source_evidence(
                            connection, version, products, atlas["wavelengths"][0]["id"]
                        )
                        detection = None
                        if snapshots:
                            detection = run_previews(quota, directory, len(products))
                        publish_generation(
                            connection,
                            quota,
                            request_id,
                            token,
                            fingerprint,
                            evidence,
                            snapshots,
                            len(products),
                            detection,
                            inventory=frozen,
                        )
            return 0
        except LeaseLost:
            logger.warning("Request %s lost its processing lease", request_id)
            return 1
        except ProcessingVersionMismatch:
            logger.warning(
                "Request %s has an incompatible processing version", request_id
            )
            finish(ledger, request_id, token, "failed", VERSION_ERROR)
            return 1
        except WorkLimit as error:
            logger.info("Request %s reached the %s limit", request_id, error.reason)
            finish(
                ledger,
                request_id,
                token,
                "limited",
                str(error),
            )
            return 1
        except Exception:
            logger.exception("Request %s failed", request_id)
            finish(
                ledger,
                request_id,
                token,
                "failed",
                "The region could not be processed. Try again or refresh the request.",
            )
            return 1


def run_previews(quota: Budget, directory: Path, available: int) -> dict[str, Any]:
    """Prepare bounded individual-exposure previews without running a candidate search."""
    deadline = min(
        time.monotonic() + DETECTION_TIME_LIMIT, quota.deadline - DETECTION_TIME_RESERVE
    )
    result = {
        "run": {
            "id": str(uuid4()),
            "request_id": quota.request_id,
            "algorithm_version": DETECTION_VERSION,
            "ranker": RANKER_DEFAULT,
            "frame_hash": "",
            "frame_count": 0,
            "status": "skipped",
            "summary": {
                "purpose": "previews",
                "reason": "time_limit",
                "message": "Exposure previews reached their time limit. The imagery is unaffected.",
                "frames_available": available,
                "frames_used": 0,
            },
        },
        "candidates": [],
    }
    output = directory / "candidate-run.json"
    command = [
        sys.executable,
        str(Path(__file__).resolve()),
        "--detect",
        quota.request_id,
        quota.token,
        str(quota.deadline),
        str(output.resolve()),
        str(deadline),
    ]
    try:
        directory.mkdir(parents=True, exist_ok=True)
        output.unlink(missing_ok=True)
        quota.check()
        if time.monotonic() >= deadline:
            return result
        with subprocess.Popen(command) as child:
            try:
                while True:
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        child.kill()
                        child.wait()
                        return (
                            json.loads(output.read_text())
                            if output.is_file()
                            else result
                        )
                    try:
                        child.wait(timeout=min(1, remaining))
                        break
                    except subprocess.TimeoutExpired:
                        quota.check()
                quota.check()
                if child.returncode and not output.is_file():
                    raise RuntimeError(
                        f"Preview preparation exited with code {child.returncode}"
                    )
                return json.loads(output.read_text())
            finally:
                if child.poll() is None:
                    child.kill()
                child.wait()
    except LeaseLost:
        raise
    except Exception as error:
        logger.exception("Exposure preview subprocess failed")
        result["run"]["status"] = "failed"
        result["run"]["summary"].update(
            reason="error",
            message=f"Exposure preview preparation failed ({type(error).__name__}). The imagery is unaffected.",
        )
        return result
    finally:
        try:
            output.unlink(missing_ok=True)
        except OSError:
            logger.warning("Could not remove the temporary preview result")


def prepare_previews(
    request_id: str, token: str, deadline: str, output: str, detection_deadline: str
) -> int:
    from database import finite_json
    from detect_candidates import detect_region
    from discover import json_value
    from inspect_fits import shared_reads
    from publish import storage_client

    with connect() as ledger:
        quota = Budget(ledger, request_id, token)
        quota.deadline = float(deadline)
        quota.check()
        job = ledger.execute(
            "SELECT * FROM atlas_region_requests WHERE id=? AND lease_token=?",
            (request_id, token),
        ).fetchone()
        if not job:
            raise LeaseLost("Request lease expired")
        atlas = region_config(job["parameters"], request_id)
        atlas["region_id"] = str(job["region_id"])
        with limit_work(quota), quota.buffered(), shared_reads():
            products, _, version = prepare_inventory(ledger, job, atlas, quota)
            destination = Path(output)
            destination.parent.mkdir(parents=True, exist_ok=True)

            def save_result(value: dict[str, Any]) -> None:
                temporary = destination.with_suffix(".json.part")
                temporary.write_text(
                    json.dumps(json_value(finite_json(value)), allow_nan=False)
                )
                temporary.replace(destination)

            result = detect_region(
                atlas,
                version,
                products,
                destination.parent,
                quota,
                storage=storage_client(),
                checkpoint=save_result,
                stop_at=float(detection_deadline),
                search=False,
            )
            save_result(result)
    return 0


def finish(connection, request_id, token, state, error, *, product=False):
    table = "atlas_product_requests" if product else "atlas_region_requests"
    connection.execute(
        f"""UPDATE {table} SET state=?,error=?,lease_token=NULL,lease_expires_at=NULL,updated_at={NOW}
        WHERE id=? AND lease_token=? AND lease_expires_at>{NOW}""",
        (state, error, request_id, token),
    )


# The request is runnable: queued, or active with an expired lease. Binds the `ACTIVE` states as a JSON array.
RUNNABLE = f"""attempts<3 AND (state='queued' OR (state IN (SELECT value FROM json_each(?))
    AND lease_expires_at<={NOW}))"""


# shortcut: Drain older workers before new-version admission; use version-aware claims for rolling upgrades.
def claim(connection):
    active = list(ACTIVE)
    with connection.batch() as batch:
        for table in ("atlas_region_requests", "atlas_product_requests"):
            batch.execute(
                f"""UPDATE {table} SET state='failed',error='The worker stopped repeatedly. Retry the request.',
                lease_token=NULL,lease_expires_at=NULL,updated_at={NOW}
                WHERE state IN (SELECT value FROM json_each(?)) AND lease_expires_at<={NOW} AND attempts>=3""",
                (active,),
            )
    queues = connection.execute(
        f"""SELECT 'region' AS kind,min(created_at) AS oldest FROM atlas_region_requests
          WHERE {RUNNABLE} HAVING count(*)>0
        UNION ALL SELECT 'product' AS kind,min(created_at) AS oldest FROM atlas_product_requests
          WHERE {RUNNABLE} HAVING count(*)>0
        ORDER BY oldest,kind""",
        (active, active),
    ).fetchall()
    for queue in queues:
        product = queue["kind"] == "product"
        table = "atlas_product_requests" if product else "atlas_region_requests"
        token = str(uuid4())
        # One statement claims atomically: D1 applies writes one at a time, so no other worker sees the row
        # between the subquery and the update. This replaces `FOR UPDATE SKIP LOCKED`.
        row = connection.execute(
            f"""UPDATE {table} SET state='discovering',lease_token=?,
              lease_expires_at={at("+90 seconds")},attempts=attempts+1,error=NULL,
              counts=json_remove(counts,'$.detecting'),updated_at={NOW}
              WHERE id=(SELECT id FROM {table} WHERE {RUNNABLE} ORDER BY created_at,id LIMIT 1)
              AND {RUNNABLE} RETURNING id""",
            (token, active, active),
        ).fetchone()
        if row:
            return (
                (str(row["id"]), token, "product")
                if product
                else (str(row["id"]), token)
            )
    return None


def run_one(connection, job):
    request_id, token = job[:2]
    product = len(job) == 3 and job[2] == "product"
    table = "atlas_product_requests" if product else "atlas_region_requests"
    command = [
        sys.executable,
        str(Path(__file__).resolve()),
        "--execute-product" if product else "--execute",
        request_id,
        token,
    ]
    started = time.monotonic()
    with subprocess.Popen(command, start_new_session=os.name == "posix") as child:
        try:
            while True:
                try:
                    child.wait(timeout=15)
                    break
                except subprocess.TimeoutExpired:
                    if time.monotonic() - started >= TIME_LIMIT:
                        finish(
                            connection,
                            request_id,
                            token,
                            "limited",
                            str(WorkLimit("time")),
                            product=product,
                        )
                        return
                    try:
                        row = connection.execute(
                            f"""UPDATE {table} SET lease_expires_at={at("+90 seconds")},updated_at={NOW}
                            WHERE id=? AND lease_token=? AND lease_expires_at>{NOW} RETURNING id""",
                            (request_id, token),
                        ).fetchone()
                    except DataError:
                        # The lease outlives several missed renewals, and an expired one ends the job below.
                        continue
                    if not row:
                        return
        finally:
            if os.name == "posix":
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                child.wait()
            elif os.name == "nt":
                subprocess.run(
                    ["taskkill", "/PID", str(child.pid), "/T", "/F"],
                    capture_output=True,
                    check=False,
                )
                child.wait()
            elif child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()
    finish(
        connection,
        request_id,
        token,
        "failed",
        "The processing worker stopped. Try again.",
        product=product,
    )


def drain(once=False):
    with connect() as connection:
        while job := claim(connection):
            run_one(connection, job)
            if once:
                return


def queue_health(connection):
    active = list(ACTIVE)
    row = connection.execute(
        f"""WITH jobs AS (
          SELECT state,attempts,lease_expires_at FROM atlas_region_requests
          UNION ALL SELECT state,attempts,lease_expires_at FROM atlas_product_requests
        ) SELECT
          coalesce(max((state='queued' AND attempts<3) OR
            (state IN (SELECT value FROM json_each(?)) AND lease_expires_at<={NOW})),0) AS outstanding,
          min(lease_expires_at) FILTER (
            WHERE state IN (SELECT value FROM json_each(?)) AND lease_expires_at>{NOW}
          ) AS next_expiry
        FROM jobs""",
        (active, active),
    ).fetchone()
    return bool(row["outstanding"]), (
        row["next_expiry"].astimezone(UTC).isoformat() if row["next_expiry"] else None
    )


def exit_on_sigterm():
    # As container PID 1, Python ignores SIGTERM without a handler, so the Container SDK's stop() never ends it.
    def stop(signum, _frame):
        raise SystemExit(128 + signum)

    signal.signal(signal.SIGTERM, stop)


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self):
        self.lock = threading.Lock()
        self.busy = False
        super().__init__(("0.0.0.0", 8080), Handler)

    def wake(self):
        with self.lock:
            if self.busy:
                return
            self.busy = True

        def run():
            try:
                drain()
            except Exception:
                logger.exception("Worker stopped")
            finally:
                with self.lock:
                    self.busy = False

        threading.Thread(target=run, daemon=True).start()

    def index(self):
        with self.lock:
            if self.busy:
                return
            self.busy = True

        def run():
            try:
                subprocess.run(
                    [
                        sys.executable,
                        str(Path(__file__).with_name("observation_index.py")),
                        "--pages",
                        "10",
                    ],
                    check=True,
                    timeout=600,
                )
            except Exception:
                logger.exception(
                    "Observation indexing stopped; its checkpoint is retained"
                )
            finally:
                with self.lock:
                    self.busy = False

        threading.Thread(target=run, daemon=True).start()


class Handler(JsonHandler):
    @property
    def worker_server(self) -> Server:
        return cast(Server, self.server)

    def do_GET(self):
        self.dispatch(self.get)

    def do_HEAD(self):
        self.dispatch(self.get)

    def do_POST(self):
        self.dispatch(self.post)

    def get(self):
        if self.route == "/spectrum":
            # HEAD must not start an archive read.
            if self.command != "GET":
                self.respond(405, {"error": "Method not allowed"})
                return
            from spectrum import handle

            self.respond(*handle(self.query))
            return
        if self.route != "/health":
            self.respond(404, {"error": "Not found"})
            return
        try:
            with connect() as connection:
                outstanding, next_expiry = queue_health(connection)
            self.respond(
                200,
                {
                    "busy": self.worker_server.busy,
                    "outstanding": outstanding,
                    "next_expiry": next_expiry,
                },
            )
        except Exception:
            logger.exception("Region queue health check failed")
            self.respond(
                503,
                {
                    "busy": self.worker_server.busy,
                    "outstanding": True,
                    "next_expiry": None,
                },
            )

    def post(self):
        if self.route == "/index":
            self.worker_server.index()
        elif self.route == "/wake":
            self.worker_server.wake()
        else:
            self.respond(404, {"error": "Not found"})
            return
        self.respond(202, {"accepted": True})


def main():
    configure_ca()
    parser = argparse.ArgumentParser(
        description="Process bounded on-demand SPHEREx regions"
    )
    parser.add_argument(
        "--serve",
        action="store_true",
        help="Serve private container health and wake endpoints",
    )
    parser.add_argument(
        "--once", action="store_true", help="Process at most one queued request"
    )
    parser.add_argument(
        "--detect",
        nargs=5,
        help=argparse.SUPPRESS,
    )
    parser.add_argument(
        "--execute",
        nargs=2,
        metavar=("REQUEST_ID", "LEASE_TOKEN"),
        help=argparse.SUPPRESS,
    )
    parser.add_argument(
        "--execute-product",
        nargs=2,
        metavar=("REQUEST_ID", "LEASE_TOKEN"),
        help=argparse.SUPPRESS,
    )
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    if args.detect:
        return prepare_previews(*args.detect)
    if args.execute:
        return execute(*args.execute)
    if args.execute_product:
        from product_worker import execute_product

        return execute_product(*args.execute_product)
    if args.serve:
        exit_on_sigterm()
        with Server() as server:
            server.serve_forever()
    else:
        drain(once=args.once)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
