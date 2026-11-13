"""Move version-rooted assets into their owning region after deploying compatible readers."""

import argparse
import copy
import hashlib
import json
import os
import re
import tempfile
from contextlib import closing

import truststore

truststore.inject_into_ssl()

from botocore.exceptions import ClientError
from database import connect
from psycopg.types.json import Jsonb
from publish import asset_prefix, storage_client


def replace_key(key, version, prefix):
    if key.startswith(f"{version}/"):
        key = f"{prefix}/{key[len(version) + 1 :]}"
    if not key.startswith(f"{prefix}/"):
        raise ValueError("Asset key is outside its owning region/version")
    return key


def metadata_keys(metadata, version, prefix):
    result = copy.deepcopy(metadata)
    if "source_key" in result:
        result["source_key"] = replace_key(result["source_key"], version, prefix)
    for group in result.get("groups", {}).values():
        if "key" in group:
            group["key"] = replace_key(group["key"], version, prefix)
    if "asset_keys" in result:
        result["asset_keys"] = {
            name: replace_key(key, version, prefix)
            for name, key in result["asset_keys"].items()
        }
    return result


def digest_body(response, target=None):
    digest = hashlib.sha256()
    with closing(response["Body"]) as body:
        for chunk in body.iter_chunks(1 << 20):
            digest.update(chunk)
            if target is not None:
                target.write(chunk)
    return digest.digest()


def copy_verified(storage, old, new):
    with tempfile.TemporaryFile(dir=".tmp") as file:
        response = storage.get_object(Bucket="main", Key=old)
        expected = digest_body(response, file)
        try:
            current = storage.get_object(Bucket="main", Key=new)
        except ClientError as error:
            if error.response["ResponseMetadata"]["HTTPStatusCode"] != 404:
                raise
            file.seek(0)
            storage.put_object(
                Bucket="main",
                Key=new,
                Body=file,
                ContentType=response.get("ContentType", "application/octet-stream"),
                Metadata=response.get("Metadata", {}),
            )
            current = storage.get_object(Bucket="main", Key=new)
        if digest_body(current) != expected:
            raise ValueError(f"Copied object differs: {new}")


def lock_catalog(connection):
    connection.execute("SET LOCAL lock_timeout='5s'")
    connection.execute(
        "LOCK TABLE atlas_region_requests,atlas_region_generations,atlas_sources,atlas_snapshots IN SHARE ROW EXCLUSIVE MODE"
    )
    tables = connection.execute(
        "SELECT to_regclass('atlas_candidate_runs') IS NOT NULL AS runs, to_regclass('atlas_candidates') IS NOT NULL AS candidates"
    ).fetchone()
    if tables["runs"] != tables["candidates"]:
        raise ValueError("Candidate catalog is incomplete; cannot verify ownership")
    if tables["runs"]:
        connection.execute(
            "LOCK TABLE atlas_candidate_runs,atlas_candidates IN SHARE ROW EXCLUSIVE MODE"
        )
        required = {
            "atlas_candidate_runs": {"id", "request_id", "generation_id", "summary"},
            "atlas_candidates": {"id", "run_id", "candidate_key", "evidence"},
        }
        columns = connection.execute(
            "SELECT table_name,column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name = ANY(%s)",
            (list(required),),
        ).fetchall()
        for table, names in required.items():
            if not names <= {
                row["column_name"] for row in columns if row["table_name"] == table
            }:
                raise ValueError(
                    "Unsupported candidate catalog; cannot verify ownership"
                )
    if connection.execute(
        "SELECT 1 FROM atlas_region_requests WHERE state IN ('queued','discovering','reading','processing','publishing') LIMIT 1"
    ).fetchone():
        raise ValueError("Drain queued and active jobs before migrating storage")
    return tables["runs"]


def candidate_references(connection, storage, versions, mode):
    runs = connection.execute(
        """SELECT r.id,r.summary,q.region_id,g.id AS generation,g.snapshot_ids,
        count(DISTINCT s.id) AS matched,array_agg(DISTINCT s.atlas_version)
          FILTER (WHERE s.id IS NOT NULL) AS snapshot_versions
        FROM atlas_candidate_runs r
        LEFT JOIN atlas_region_generations g ON g.id=r.generation_id AND g.request_id=r.request_id
        LEFT JOIN atlas_region_requests q ON q.id=g.request_id
        LEFT JOIN atlas_snapshots s ON g.snapshot_ids ? s.id::text
          AND s.metadata->>'region_request_id'=q.id::text
        GROUP BY r.id,q.region_id,g.id,g.snapshot_ids"""
    ).fetchall()
    owners = {str(row["id"]): row for row in runs}

    def owned_key(owner, key, suffix):
        snapshots = owner.get("snapshot_ids")
        found = owner.get("snapshot_versions") or []
        if (
            not owner.get("generation")
            or not owner.get("region_id")
            or not isinstance(snapshots, list)
            or not snapshots
            or owner["matched"] != len(snapshots)
            or len(found) != 1
        ):
            raise ValueError(
                "Candidate evidence has no unique owning generation/version"
            )
        version = found[0]
        prefix = asset_prefix({"region_id": owner["region_id"]}, version)
        if versions.get(version) != prefix:
            raise ValueError("Candidate evidence has conflicting region ownership")
        old, new = f"{version}/{suffix}", f"{prefix}/{suffix}"
        if key not in (old, new):
            raise ValueError("Candidate evidence key does not match its owner")
        if mode == "verify" and key != new:
            raise ValueError("Candidate evidence still references legacy storage")
        if mode != "plan":
            storage.head_object(Bucket="main", Key=new)
        return new

    for row in connection.execute(
        "SELECT id,run_id,candidate_key,evidence FROM atlas_candidates WHERE evidence->'cutouts' ? 'key'"
    ).fetchall():
        owner = owners.get(str(row["run_id"]))
        candidate = row["candidate_key"]
        cutouts = row["evidence"].get("cutouts")
        if (
            not owner
            or not re.fullmatch(r"[a-f0-9]{16}", candidate or "")
            or not isinstance(cutouts, dict)
        ):
            raise ValueError("Candidate evidence has an invalid owner or key")
        evidence = copy.deepcopy(row["evidence"])
        evidence["cutouts"]["key"] = owned_key(
            owner, cutouts.get("key"), f"candidates/{row['run_id']}/{candidate}.png"
        )
        if mode == "write" and evidence != row["evidence"]:
            connection.execute(
                "UPDATE atlas_candidates SET evidence=%s WHERE id=%s",
                (Jsonb(evidence), row["id"]),
            )

    for owner in runs:
        summary = owner.get("summary")
        exposures = summary.get("exposures") if isinstance(summary, dict) else None
        if not isinstance(exposures, dict) or "key" not in exposures:
            continue
        count = exposures.get("frames_total")
        if type(count) is not int or not 1 <= count <= 150:
            raise ValueError("Exposure evidence has an invalid frame count")
        updated = copy.deepcopy(summary)
        updated["exposures"]["key"] = owned_key(
            owner, exposures["key"], f"exposures/{owner['id']}-{count}.png"
        )
        if mode == "write" and updated != summary:
            connection.execute(
                "UPDATE atlas_candidate_runs SET summary=%s WHERE id=%s",
                (Jsonb(updated), owner["id"]),
            )


def catalog_references(connection, storage, versions, mode):
    for version, prefix in versions.items():
        for table in ("atlas_sources", "atlas_snapshots"):
            for row in connection.execute(
                f"SELECT * FROM {table} WHERE atlas_version=%s", (version,)
            ).fetchall():
                metadata = metadata_keys(row["metadata"], version, prefix)
                keys = list(metadata.get("asset_keys", {}).values())
                keys += [
                    g["key"] for g in metadata.get("groups", {}).values() if "key" in g
                ]
                if "source_key" in metadata:
                    keys.append(metadata["source_key"])
                if table == "atlas_snapshots":
                    root = replace_key(row["object_prefix"], version, prefix)
                    if root != f"{prefix}/snapshots/{row['id']}":
                        raise ValueError("Snapshot prefix does not match its ID")
                    keys += [
                        f"{root}/{p}"
                        for p in metadata["assets"]
                        if p not in metadata.get("asset_keys", {})
                    ]
                if mode == "verify" and (
                    metadata != row["metadata"]
                    or (table == "atlas_snapshots" and root != row["object_prefix"])
                ):
                    raise ValueError("Catalog still references legacy storage")
                if mode != "plan":
                    for key in keys:
                        storage.head_object(Bucket="main", Key=key)
                if mode == "write":
                    connection.execute(
                        f"UPDATE {table} SET metadata=%s WHERE id=%s",
                        (Jsonb(metadata), row["id"]),
                    )
                    if table == "atlas_snapshots":
                        connection.execute(
                            "UPDATE atlas_snapshots SET object_prefix=%s WHERE id=%s",
                            (root, row["id"]),
                        )


def migrate(apply=False, delete_old=False):
    storage = storage_client()
    with connect(os.environ["DATABASE_URL"]) as connection, connection.transaction():
        has_candidates = lock_catalog(connection)
        rows = connection.execute(
            """SELECT inventory->>'version' AS version,region_id FROM atlas_region_requests
            WHERE inventory->>'version' IS NOT NULL UNION
            SELECT s.atlas_version,r.region_id FROM atlas_snapshots s
            JOIN atlas_region_requests r ON r.id::text=s.metadata->>'region_request_id'"""
        ).fetchall()
        versions = {}
        for row in rows:
            version = row["version"]
            prefix = asset_prefix({"region_id": row["region_id"]}, version)
            if version in versions and versions[version] != prefix:
                raise ValueError("Storage version belongs to multiple regions")
            versions[version] = prefix
        objects = []
        for page in storage.get_paginator("list_objects_v2").paginate(Bucket="main"):
            for item in page.get("Contents", []):
                version = item["Key"].split("/")[0]
                if re.fullmatch(r"[a-f0-9]{24}", version):
                    if version not in versions:
                        raise ValueError(f"Unowned legacy storage version: {version}")
                    objects.append(
                        (
                            item["Key"],
                            replace_key(item["Key"], version, versions[version]),
                        )
                    )
        if apply:
            for old, new in objects:
                copy_verified(storage, old, new)
        mode = "write" if apply else "plan"
        catalog_references(connection, storage, versions, mode)
        if has_candidates:
            candidate_references(connection, storage, versions, mode)
    if apply and delete_old:
        # Delete after the reference commit so rollback cannot restore links to deleted objects.
        with (
            connect(os.environ["DATABASE_URL"]) as connection,
            connection.transaction(),
        ):
            has_candidates = lock_catalog(connection)
            catalog_references(connection, storage, versions, "verify")
            if has_candidates:
                candidate_references(connection, storage, versions, "verify")
            for old, _ in objects:
                storage.delete_object(Bucket="main", Key=old)
    print(
        json.dumps(
            {
                "applied": apply,
                "deleted_old": apply and delete_old,
                "objects": len(objects),
                "regions": sorted({p.split("/")[1] for p in versions.values()}),
            }
        )
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--delete-old", action="store_true")
    args = parser.parse_args()
    os.makedirs(".tmp", exist_ok=True)
    migrate(args.apply, args.delete_old)
