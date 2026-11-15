"""Run and publish a single lease-fenced scientific product."""

import logging
import os
import re
import tempfile
from pathlib import Path
from uuid import UUID

from config import DETECTION_VERSION
from database import connect, finite_json, keep_alive
from inspect_fits import MAX_FITS_BYTES
from psycopg.types.json import Jsonb
from publish import download_reference, storage_client, upload_file
from region_budget import Budget, LeaseLost, WorkLimit, limit_work

LOG = logging.getLogger("product_worker")
NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,100}\.(?:png|fits|json)\Z")
VERSION = "2"


def finish(connection, request_id, token, state, error):
    connection.execute(
        """UPDATE atlas_product_requests SET state=%s,error=%s,lease_token=NULL,
        lease_expires_at=NULL,updated_at=now()
        WHERE id=%s AND lease_token=%s AND lease_expires_at>now()""",
        (state, error, request_id, token),
    )


def parent_cube(connection, storage, cube_id, directory):
    cube_id = str(UUID(cube_id))
    parent = connection.execute(
        """SELECT id,kind,state,result,assets,object_prefix FROM atlas_product_requests
        WHERE id=%s""",
        (cube_id,),
    ).fetchone()
    if not parent or parent["kind"] != "cube" or parent["state"] != "ready":
        raise ValueError("A completed cube is required")
    prefix = parent["object_prefix"]
    if not re.fullmatch(rf"products/{cube_id}/[0-9a-f-]{{36}}", prefix or ""):
        raise ValueError("Invalid cube asset prefix")
    if "cube.fits" not in parent["assets"]:
        raise ValueError("The cube data is unavailable")
    download_reference(storage, f"{prefix}/cube.fits", directory / "cube.fits")
    return parent["result"]


def output_files(manifest, kind, directory):
    if not isinstance(manifest, dict) or manifest.get("kind") != kind:
        raise ValueError("Invalid product manifest")
    assets = manifest.get("assets")
    if not isinstance(assets, dict) or not assets or len(assets) > 105:
        raise ValueError("Invalid product assets")
    files = {}
    base = directory.resolve()
    for name, relative in assets.items():
        if (
            not isinstance(name, str)
            or not NAME.fullmatch(name)
            or not isinstance(relative, str)
        ):
            raise ValueError("Invalid product asset name")
        path = (base / relative).resolve()
        maximum = {".fits": MAX_FITS_BYTES, ".png": 16 * 1024**2, ".json": 1024**2}[
            Path(name).suffix
        ]
        if (
            not path.is_relative_to(base)
            or not path.is_file()
            or path.suffix != Path(name).suffix
            or not 0 < path.stat().st_size <= maximum
        ):
            raise ValueError("Invalid product asset path")
        files[name] = path
    return files


def execute_product(request_id, token):
    request_id, token = str(UUID(request_id)), str(UUID(token))
    with (
        connect(os.environ["DATABASE_URL"]) as connection,
        connect(os.environ["DATABASE_URL"]) as ledger,
    ):
        quota = Budget(ledger, request_id, token, product=True)
        try:
            quota.check()
            job = connection.execute(
                "SELECT * FROM atlas_product_requests WHERE id=%s AND lease_token=%s",
                (request_id, token),
            ).fetchone()
            if not job:
                raise LeaseLost("Request lease expired")
            expected_version = (
                DETECTION_VERSION if job["kind"] == "candidates" else VERSION
            )
            if job["version"] != expected_version:
                raise ValueError("Unsupported product version")
            params = {**job["parameters"], "_inventory": job["inventory"]}
            with limit_work(quota), keep_alive(connection):
                Path(".tmp").mkdir(exist_ok=True)
                with tempfile.TemporaryDirectory(
                    prefix="product-", dir=".tmp"
                ) as temporary:
                    directory = Path(temporary)
                    storage = storage_client()
                    if job["kind"] == "candidates":
                        from candidate_worker import run_candidates

                        run_candidates(connection, storage, job, quota, directory)
                        return 0
                    if job["kind"] == "cube":
                        from spectral_products import run_cube

                        manifest = run_cube(params, quota, directory)
                    elif job["kind"] == "rgb":
                        from spectral_products import run_rgb

                        parent = parent_cube(
                            connection, storage, params["cube_id"], directory
                        )
                        manifest = run_rgb(params, parent, quota, directory)
                    elif job["kind"] == "difference":
                        from calibrated_difference import run_difference

                        manifest = run_difference(params, quota, directory)
                    else:
                        raise ValueError("Unsupported product kind")
                    if (
                        isinstance(manifest, dict)
                        and manifest.get("available") is False
                    ):
                        if manifest.get("kind") != job["kind"]:
                            raise ValueError("Invalid empty product manifest")
                        reason = (
                            "No validated exposure pair was found in the sampled observations."
                            if manifest.get("reason")
                            == "No validated exposure pair was found in the sampled observations."
                            else "No usable data was found for these settings."
                        )
                        result = finite_json(
                            {**manifest, "reason": reason, "assets": {}}
                        )
                        quota.stage("publishing")
                        with connection.transaction():
                            quota.fence(connection)
                            connection.execute(
                                """UPDATE atlas_product_requests SET state='empty',result=%s,assets='[]'::jsonb,
                                object_prefix=NULL,error=%s,lease_token=NULL,lease_expires_at=NULL,updated_at=now()
                                WHERE id=%s AND lease_token=%s""",
                                (Jsonb(result), reason, request_id, token),
                            )
                        return 0
                    files = output_files(manifest, job["kind"], directory)
                    quota.stage("publishing", {"assets": len(files)})
                    prefix = f"products/{request_id}/{token}"
                    for name, path in files.items():
                        quota.check()
                        upload_file(storage, path, f"{prefix}/{name}")
                    result = finite_json(
                        {**manifest, "assets": {name: name for name in files}}
                    )
                    with connection.transaction():
                        quota.fence(connection)
                        connection.execute(
                            """UPDATE atlas_product_requests SET state='ready',result=%s,assets=%s,object_prefix=%s,
                            error=NULL,lease_token=NULL,lease_expires_at=NULL,updated_at=now()
                            WHERE id=%s AND lease_token=%s""",
                            (
                                Jsonb(result),
                                Jsonb(list(files)),
                                prefix,
                                request_id,
                                token,
                            ),
                        )
            return 0
        except LeaseLost:
            LOG.warning("Product %s lost its processing lease", request_id)
        except WorkLimit as error:
            finish(ledger, request_id, token, "limited", str(error))
        except Exception:
            LOG.exception("Product %s failed", request_id)
            finish(
                ledger,
                request_id,
                token,
                "failed",
                "Product processing failed. Try again.",
            )
    return 1
