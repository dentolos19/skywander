"""Copies the Neon catalog into D1 and the Neon `main` bucket into R2 for one stage (decision 0112).

Run it with the source and target credentials in the environment:

    uv run --with "psycopg[binary]" --with boto3 --with requests python scripts/migrate-neon.py --stage staging load
    uv run --with "psycopg[binary]" --with boto3 --with requests python scripts/migrate-neon.py --stage staging sync
    uv run --with "psycopg[binary]" --with boto3 --with requests python scripts/migrate-neon.py --stage staging verify

- `NEON_DATABASE_URL`: the Neon Postgres connection string.
- `NEON_S3_ENDPOINT`, `NEON_S3_ACCESS_KEY_ID`, `NEON_S3_SECRET_ACCESS_KEY`: a read-only Neon storage credential.
- `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`: a token with D1 and R2 write access.

`load` bulk-imports the observation index into an empty D1 database through the D1 import API, then upserts the small
tables and copies every object. `sync` upserts the small `atlas_*` and `spherex_partitions`/`spherex_releases` tables and copies missing or changed objects,
so it can run again right before and after the cutover. `verify` compares row counts, the small tables row by row, the
observation keys per partition, and every object's size and MD5. Observations get new integer ids from D1, and the
R*Tree triggers fill `spherex_observation_bounds`.
"""

import argparse
import hashlib
import json
import math
import os
import sys
import time
import urllib.parse
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime
from decimal import Decimal
from pathlib import Path

import boto3
import psycopg  # ty: ignore[import-not-found] - installed with `uv run --with`, as the docstring shows.
import requests
from botocore.config import Config

WORKER = "tekong"
SOURCE_BUCKET = "main"
STATEMENT_LIMIT = 90_000
FILE_LIMIT = 400_000_000
API = "https://api.cloudflare.com/client/v4"

# Parents before children, so foreign keys hold at every step.
SMALL_TABLES = [
    "spherex_releases",
    "spherex_partitions",
    "atlas_regions",
    "atlas_region_requests",
    "atlas_region_generations",
    "atlas_product_requests",
    "atlas_candidate_runs",
    "atlas_candidates",
    "atlas_snapshots",
    "atlas_sources",
]
OBSERVATIONS = "spherex_observations"
OBSERVATION_COLUMNS = [
    "scan",
    "key",
    "partition",
    "etag",
    "bytes",
    "detector",
    "observed_at",
    "em_min",
    "em_max",
    "x",
    "y",
    "z",
    "radius",
    "chord",
    "metadata",
]
PRIMARY_KEYS = {"spherex_releases": "release", "spherex_partitions": "prefix"}


def resource_name(stage):
    """Matches `names` in alchemy.run.ts."""
    if stage == "production":
        return WORKER
    return (
        WORKER
        + "-"
        + "".join(c if c.isalnum() or c == "-" else "-" for c in stage.lower())
    )


def convert(value):
    """Converts a Postgres value to the D1 representation in the Engineering Standards."""
    if value is None or isinstance(value, (str, int)) and not isinstance(value, bool):
        return value
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError(f"Non-finite number {value} has no SQLite representation")
        return value
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, uuid.UUID):
        return str(value).lower()
    if isinstance(value, datetime):
        return (
            value.astimezone(UTC)
            .isoformat(timespec="milliseconds")
            .replace("+00:00", "Z")
        )
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, (dict, list)):
        return json.dumps(
            value, separators=(",", ":"), ensure_ascii=False, allow_nan=False
        )
    raise TypeError(f"Unsupported value {type(value).__name__}")


def literal(value):
    if value is None:
        return "NULL"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        return repr(value)
    text = str(value)
    if "\x00" in text:
        raise ValueError("NUL character in text value")
    return "'" + text.replace("'", "''") + "'"


class Cloudflare:
    def __init__(self, stage):
        self.account = os.environ["CLOUDFLARE_ACCOUNT_ID"]
        self.session = requests.Session()
        self.session.headers["Authorization"] = (
            f"Bearer {os.environ['CLOUDFLARE_API_TOKEN']}"
        )
        self.name = resource_name(stage)
        databases = self.call("GET", f"/d1/database?name={self.name}")
        matches = [d for d in databases if d["name"] == self.name]
        if len(matches) != 1:
            sys.exit(
                f"D1 database {self.name} not found; deploy the Database and Bucket resources first."
            )
        self.database = matches[0]["uuid"]

    def call(self, method, path, **kwargs):
        for attempt in range(6):
            response = self.session.request(
                method, f"{API}/accounts/{self.account}{path}", timeout=300, **kwargs
            )
            if response.status_code in (429, 500, 502, 503, 504) and attempt < 5:
                time.sleep(2**attempt)
                continue
            body = response.json()
            if not body.get("success", False):
                raise RuntimeError(
                    f"{method} {path.split('?')[0]} failed: {body.get('errors')}"
                )
            return body["result"]
        raise RuntimeError("unreachable")

    def query(self, sql, params=()):
        result = self.call(
            "POST",
            f"/d1/database/{self.database}/query",
            json={"sql": sql, "params": list(params)},
        )
        return result[-1]["results"]

    def import_sql(self, path):
        """Runs one SQL file through the D1 import API: init, upload, ingest, and poll."""
        data = path.read_bytes()
        etag = hashlib.md5(data).hexdigest()
        url = f"/d1/database/{self.database}/import"
        init = self.call("POST", url, json={"action": "init", "etag": etag})
        upload = requests.put(
            init["upload_url"],
            data=data,
            headers={"Content-Length": str(len(data))},
            timeout=3600,
        )
        if (
            upload.status_code != 200
            or upload.headers.get("ETag", "").strip('"') != etag
        ):
            raise RuntimeError(
                f"Upload of {path.name} failed with HTTP {upload.status_code}"
            )
        status = self.call(
            "POST",
            url,
            json={"action": "ingest", "etag": etag, "filename": init["filename"]},
        )
        while True:
            if not status.get("success", True):
                raise RuntimeError(
                    f"Import of {path.name} failed: {status.get('error')}"
                )
            if status.get("status") == "complete":
                break
            if status.get("status") == "error":
                raise RuntimeError(
                    f"Import of {path.name} failed: {status.get('errors')} {status.get('messages')}"
                )
            time.sleep(5)
            status = self.call(
                "POST",
                url,
                json={"action": "poll", "current_bookmark": status["at_bookmark"]},
            )
        print(f"  imported {path.name} ({len(data) / 1e6:.0f} MB)", flush=True)

    def objects(self):
        found, cursor = {}, None
        while True:
            params = {"per_page": 1000, **({"cursor": cursor} if cursor else {})}
            response = self.session.get(
                f"{API}/accounts/{self.account}/r2/buckets/{self.name}/objects",
                params=params,
                timeout=120,
            )
            body = response.json()
            if not body.get("success"):
                raise RuntimeError(f"R2 listing failed: {body.get('errors')}")
            for item in body["result"]:
                found[item["key"]] = {
                    "size": item["size"],
                    "etag": item["etag"].strip('"'),
                }
            cursor = (body.get("result_info") or {}).get("cursor")
            if not (body.get("result_info") or {}).get("is_truncated") or not cursor:
                return found

    def put_object(self, key, data, headers):
        path = f"/r2/buckets/{self.name}/objects/{urllib.parse.quote(key, safe='/')}"
        self.call("PUT", path, data=data, headers=headers)


def neon_storage():
    return boto3.client(
        "s3",
        endpoint_url=os.environ["NEON_S3_ENDPOINT"],
        aws_access_key_id=os.environ["NEON_S3_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["NEON_S3_SECRET_ACCESS_KEY"],
        region_name=os.environ.get("NEON_S3_REGION", "ap-southeast-1"),
        config=Config(
            s3={"addressing_style": "path"},
            request_checksum_calculation="when_required",
            response_checksum_validation="when_required",
        ),
    )


def columns(neon, table):
    rows = neon.execute(
        "select column_name from information_schema.columns where table_schema='public' and table_name=%s"
        " order by ordinal_position",
        (table,),
    ).fetchall()
    return [r[0] for r in rows if r[0] != "sky_bounds"]


def rows(neon, table, names, order):
    with neon.cursor(name=f"read_{table}_{uuid.uuid4().hex[:8]}") as cursor:
        cursor.itersize = 5000
        cursor.execute(f"select {', '.join(names)} from {table} order by {order}")
        for row in cursor:
            yield [convert(v) for v in row]


def statements(table, names, records):
    """Yields multi-row INSERT statements under D1's statement length limit."""
    head = f"INSERT INTO {table} ({', '.join(names)}) VALUES "
    tail = ""
    batch, size = [], len(head) + len(tail)
    for record in records:
        value = "(" + ",".join(literal(v) for v in record) + ")"
        if len(head) + len(value) + len(tail) > STATEMENT_LIMIT:
            raise ValueError(f"A {table} row is too large for one D1 statement")
        if batch and size + len(value) + 1 > STATEMENT_LIMIT:
            yield head + ",".join(batch) + tail + ";\n"
            batch, size = [], len(head) + len(tail)
        batch.append(value)
        size += len(value) + 1
    if batch:
        yield head + ",".join(batch) + tail + ";\n"


def write_files(directory, chunks):
    directory.mkdir(parents=True, exist_ok=True)
    files, handle, size = [], None, 0
    for chunk in chunks:
        if handle is None or size + len(chunk) > FILE_LIMIT:
            if handle:
                handle.close()
            path = directory / f"{len(files):03}.sql"
            files.append(path)
            handle, size = path.open("w", encoding="utf-8"), 0
        handle.write(chunk)
        size += len(chunk.encode())
    if handle:
        handle.close()
    return files


def order_for(table):
    return PRIMARY_KEYS.get(table, "id")


def load(connect, cloudflare, directory):
    existing = {
        t: cloudflare.query(f"select count(*) as n from {t}")[0]["n"]
        for t in [*SMALL_TABLES, OBSERVATIONS]
    }
    if any(existing.values()):
        sys.exit(
            f"D1 {cloudflare.name} already holds data: {existing}. Use `sync` instead."
        )

    def chunks(neon):
        for table in ["spherex_releases", "spherex_partitions"]:
            names = columns(neon, table)
            yield from statements(
                table, names, rows(neon, table, names, order_for(table))
            )
        records = rows(neon, OBSERVATIONS, OBSERVATION_COLUMNS, "partition, key, scan")
        yield from statements(OBSERVATIONS, OBSERVATION_COLUMNS, records)

    for path in directory.glob("*.sql"):
        path.unlink()
    # Neon ends a transaction left idle during the long import, so each phase opens its own connection.
    with connect() as neon:
        files = write_files(directory, chunks(neon))
    print(f"Wrote {len(files)} SQL files to {directory}", flush=True)
    for path in files:
        cloudflare.import_sql(path)
    with connect() as neon:
        sync_tables(neon, cloudflare)


def sync_tables(neon, cloudflare):
    """Upserts the small tables one row at a time with bound parameters, which may exceed the statement limit."""
    for table in SMALL_TABLES:
        names = columns(neon, table)
        key = order_for(table)
        updates = ", ".join(f"{n}=excluded.{n}" for n in names if n != key)
        sql = (
            f"INSERT INTO {table} ({', '.join(names)}) VALUES ({', '.join('?' for _ in names)})"
            f" ON CONFLICT({key}) DO UPDATE SET {updates}"
        )
        count = 0
        for record in rows(neon, table, names, key):
            cloudflare.query(sql, record)
            count += 1
        print(f"  upserted {count} {table} rows", flush=True)


def copy_objects(cloudflare, workers=8):
    s3 = neon_storage()
    source = {}
    for page in s3.get_paginator("list_objects_v2").paginate(Bucket=SOURCE_BUCKET):
        for item in page.get("Contents", []):
            source[item["Key"]] = {
                "size": item["Size"],
                "etag": item["ETag"].strip('"'),
            }
    target = cloudflare.objects()
    pending = [k for k, v in source.items() if target.get(k) != v]
    print(
        f"Objects: {len(source)} in Neon, {len(target)} in R2, {len(pending)} to copy",
        flush=True,
    )

    def copy(key):
        response = s3.get_object(Bucket=SOURCE_BUCKET, Key=key)
        data = response["Body"].read()
        if (
            hashlib.md5(data).hexdigest() != source[key]["etag"]
            or len(data) != source[key]["size"]
        ):
            raise RuntimeError(f"{key} does not match its Neon ETag")
        headers = {
            "Content-Type": response.get("ContentType") or "application/octet-stream"
        }
        for name, field in [
            ("Cache-Control", "CacheControl"),
            ("Content-Encoding", "ContentEncoding"),
        ]:
            if response.get(field):
                headers[name] = response[field]
        cloudflare.put_object(key, data, headers)

    with ThreadPoolExecutor(workers) as pool:
        for done, _ in enumerate(pool.map(copy, pending), 1):
            if done % 50 == 0:
                print(f"  copied {done}/{len(pending)}", flush=True)
    return source


def verify(neon, cloudflare):
    problems = []
    for table in [*SMALL_TABLES, OBSERVATIONS]:
        source = neon.execute(f"select count(*) from {table}").fetchone()[0]
        target = cloudflare.query(f"select count(*) as n from {table}")[0]["n"]
        print(f"  {table}: Neon {source}, D1 {target}")
        if source != target:
            problems.append(f"{table} has {source} rows in Neon and {target} in D1")
    bounds = cloudflare.query("select count(*) as n from spherex_observation_bounds")[
        0
    ]["n"]
    observations = cloudflare.query("select count(*) as n from spherex_observations")[
        0
    ]["n"]
    if bounds != observations:
        problems.append(
            f"spherex_observation_bounds has {bounds} rows for {observations} observations"
        )

    for table in SMALL_TABLES:
        names = columns(neon, table)
        key = order_for(table)
        expected = {r[names.index(key)]: r for r in rows(neon, table, names, key)}
        actual = {
            r[key]: [r[n] for n in names]
            for r in cloudflare.query(f"select {', '.join(names)} from {table}")
        }
        for identity, record in expected.items():
            if not same(record, actual.get(identity)):
                problems.append(f"{table} row {identity} differs")

    digest = (
        "select partition, count(*) as n, sum(bytes) as bytes, min(key) as first, max(key) as last"
        " from spherex_observations group by partition"
    )
    expected = {r[0]: [r[1], r[2], r[3], r[4]] for r in neon.execute(digest).fetchall()}
    actual = {
        r["partition"]: [r["n"], r["bytes"], r["first"], r["last"]]
        for r in cloudflare.query(digest)
    }
    for partition in expected.keys() | actual.keys():
        if expected.get(partition) != actual.get(partition):
            problems.append(
                f"Observations in {partition} differ: {expected.get(partition)} vs {actual.get(partition)}"
            )

    s3 = neon_storage()
    source = {}
    for page in s3.get_paginator("list_objects_v2").paginate(Bucket=SOURCE_BUCKET):
        for item in page.get("Contents", []):
            source[item["Key"]] = {
                "size": item["Size"],
                "etag": item["ETag"].strip('"'),
            }
    target = cloudflare.objects()
    mismatched = [k for k, v in source.items() if target.get(k) != v]
    print(
        f"  objects: Neon {len(source)}, R2 {len(target)}, mismatched {len(mismatched)}"
    )
    problems += [f"Object {k} is missing or differs in R2" for k in mismatched[:20]]
    return problems


def same(left, right):
    if right is None or len(left) != len(right):
        return False
    for a, b in zip(left, right, strict=True):
        if isinstance(a, float) or isinstance(b, float):
            if (
                a is None
                or b is None
                or not math.isclose(a, b, rel_tol=1e-12, abs_tol=1e-300)
            ):
                return False
        elif isinstance(a, str) and a[:1] in "[{" and isinstance(b, str):
            if json.loads(a) != json.loads(b):
                return False
        elif a != b:
            return False
    return True


def main():
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--stage", required=True)
    parser.add_argument("command", choices=["load", "sync", "verify"])
    parser.add_argument("--directory", type=Path, default=Path(".tmp/migrate-neon"))
    args = parser.parse_args()
    cloudflare = Cloudflare(args.stage)
    print(f"Target: D1 and R2 {cloudflare.name}", flush=True)

    def connect():
        connection = psycopg.connect(os.environ["NEON_DATABASE_URL"])
        connection.read_only = True
        return connection

    if args.command == "load":
        load(connect, cloudflare, args.directory / cloudflare.name)
    elif args.command == "sync":
        with connect() as neon:
            sync_tables(neon, cloudflare)
    if args.command != "verify":
        copy_objects(cloudflare)
    with connect() as neon:
        problems = verify(neon, cloudflare)
    if problems:
        print("Verification failed:", *problems[:50], sep="\n  ")
        sys.exit(1)
    print("Verified: every table and object matches.")


if __name__ == "__main__":
    main()
