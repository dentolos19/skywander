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


def migrate(apply=False, delete_old=False):
    storage = storage_client()
    with connect(os.environ["DATABASE_URL"]) as connection, connection.transaction():
        # Block claims and catalog writes while copying; public reads remain available.
        connection.execute("SET LOCAL lock_timeout='5s'")
        connection.execute(
            "LOCK TABLE atlas_region_requests,atlas_sources,atlas_snapshots IN SHARE ROW EXCLUSIVE MODE"
        )
        if connection.execute(
            "SELECT 1 FROM atlas_region_requests WHERE state IN ('queued','discovering','reading','processing','publishing') LIMIT 1"
        ).fetchone():
            raise ValueError("Drain queued and active jobs before migrating storage")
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
            for version, prefix in versions.items():
                for table in ("atlas_sources", "atlas_snapshots"):
                    for row in connection.execute(
                        f"SELECT * FROM {table} WHERE atlas_version=%s", (version,)
                    ).fetchall():
                        metadata = metadata_keys(row["metadata"], version, prefix)
                        keys = list(metadata.get("asset_keys", {}).values())
                        keys += [
                            g["key"]
                            for g in metadata.get("groups", {}).values()
                            if "key" in g
                        ]
                        if "source_key" in metadata:
                            keys.append(metadata["source_key"])
                        if table == "atlas_snapshots":
                            root = replace_key(row["object_prefix"], version, prefix)
                            if root != f"{prefix}/snapshots/{row['id']}":
                                raise ValueError(
                                    "Snapshot prefix does not match its ID"
                                )
                            keys += [
                                f"{root}/{p}"
                                for p in metadata["assets"]
                                if p not in metadata.get("asset_keys", {})
                            ]
                        for key in keys:
                            storage.head_object(Bucket="main", Key=key)
                        connection.execute(
                            f"UPDATE {table} SET metadata=%s WHERE id=%s",
                            (Jsonb(metadata), row["id"]),
                        )
                        if table == "atlas_snapshots":
                            connection.execute(
                                "UPDATE atlas_snapshots SET object_prefix=%s WHERE id=%s",
                                (root, row["id"]),
                            )
    if apply and delete_old:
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
