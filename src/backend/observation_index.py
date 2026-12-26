"""Resumable S3 header catalog; no image preparation or IRSA requests.

Runs inside the backend container, which alone reaches the data bridge; `POST /index` on the worker starts it with
`--seconds 480`. Each page is checkpointed in the database. Use --loop for an ongoing refresh.
"""

import argparse
import io
import json
import logging
import math
import re
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC
from pathlib import Path

import truststore

truststore.inject_into_ssl()

import boto3
import numpy as np
from astropy.coordinates import SkyCoord
from astropy.io import fits
from astropy.time import Time
from astropy.wcs import WCS
from botocore import UNSIGNED
from botocore.config import Config
from database import NOW, at, connect, lease

BUCKET = "nasa-irsa-spherex"
RELEASES = ("dr1", "qr3")
KEY = re.compile(
    r"(dr1|qr3)/level2/(\d{4}W\d{2}_[^/]+)/(l2b(?:_retry)?-v(\d+)-(\d{4})-(\d+))/([1-6])/level2_(.+)D([1-6])_spx_\3\.fits$"
)
BANDS = (
    (0.70, 1.12),
    (1.08, 1.66),
    (1.60, 2.46),
    (2.38, 3.87),
    (3.79, 4.45),
    (4.38, 5.05),
)
LOG = logging.getLogger("spherex.index")


def public_s3():
    return boto3.client(
        "s3",
        region_name="us-east-1",
        endpoint_url="https://s3.us-east-1.amazonaws.com",
        config=Config(
            signature_version=UNSIGNED,
            max_pool_connections=16,
            connect_timeout=10,
            read_timeout=30,
            retries={"max_attempts": 3},
        ),
    )


def read_metadata(client, item):
    key = item["Key"]
    match = KEY.fullmatch(key)
    if not match or match[7] != match[9]:
        raise ValueError(f"Unsupported spectral-image key: {key}")
    # A bounded header range contains the primary and IMAGE headers; never decode a pixel plane.
    response = client.get_object(
        Bucket=BUCKET, Key=key, Range="bytes=0-65535", IfMatch=item["ETag"]
    )
    try:
        if (
            response["ResponseMetadata"]["HTTPStatusCode"] != 206
            or response["ContentLength"] > 65536
        ):
            raise ValueError("Archive did not honor the bounded header range")
        data = io.BytesIO(response["Body"].read(65537))
    finally:
        response["Body"].close()
    fits.Header.fromfile(data)
    header = fits.Header.fromfile(data)
    detector = int(header["DETECTOR"])
    if (
        detector != int(match[7])
        or header["OBSID"] != match[8]
        or header["EXTNAME"] != "IMAGE"
    ):
        raise ValueError("FITS identity disagrees with its S3 key")
    wcs = WCS(header, naxis=2)
    width, height = header["NAXIS1"], header["NAXIS2"]
    edge = np.linspace(-0.5, width - 0.5, 65)
    other = np.linspace(-0.5, height - 0.5, 65)
    pixels = np.concatenate(
        [
            np.column_stack([edge, np.full_like(edge, -0.5)]),
            np.column_stack([edge, np.full_like(edge, height - 0.5)]),
            np.column_stack([np.full_like(other, -0.5), other]),
            np.column_stack([np.full_like(other, width - 0.5), other]),
        ]
    )
    ra, dec = wcs.all_pix2world((width - 1) / 2, (height - 1) / 2, 0)
    center = SkyCoord(float(ra), float(dec), unit="deg")
    world = wcs.all_pix2world(pixels, 0)
    # Conservative cap: candidate overlap, not a claim of usable narrow-band pixels.
    radius = (
        float(
            np.max(
                center.separation(SkyCoord(world[:, 0], world[:, 1], unit="deg")).deg
            )
        )
        + 0.02
    )
    if not np.isfinite(world).all() or not 0 < radius <= 5:
        raise ValueError("Invalid image WCS footprint")
    observed = Time(float(header["MJD-OBS"]), format="mjd", scale="utc")
    if header.get("TIMESYS") != "UTC" or not math.isfinite(observed.mjd):
        raise ValueError("Invalid observation time")
    low, high = BANDS[detector - 1]
    cloud = {"aws": {"bucket_name": BUCKET, "region": "us-east-1", "key": key}}
    metadata = {
        "obs_publisher_did": f"s3://{BUCKET}/{key}",
        "obs_id": header["OBSID"],
        "access_url": f"https://irsa.ipac.caltech.edu/ibe/data/spherex/{key}",
        "access_format": "image/fits",
        "energy_bandpassname": f"SPHEREx-D{detector}",
        "t_min": observed.mjd,
        "t_max": float(header["MJD-END"]),
        "em_min": low * 1e-6,
        "em_max": high * 1e-6,
        "cloud_access": cloud,
        "s_region": f"CIRCLE ICRS {float(ra)} {float(dec)} {radius}",
        "index_key": key,
        "index_etag": item["ETag"],
        "index_version": 1,
    }
    x, y, z = center.cartesian.xyz.value
    return {
        "key": key,
        "etag": item["ETag"],
        "bytes": item["Size"],
        "detector": detector,
        "observed_at": observed.to_datetime(timezone=UTC),
        "em_min": low,
        "em_max": high,
        "x": float(x),
        "y": float(y),
        "z": float(z),
        "radius": radius,
        "chord": 2 * math.sin(math.radians(radius) / 2),
        "metadata": metadata,
    }


def list_partitions(client, connection):
    for release in RELEASES:
        prefixes = []
        for page in client.get_paginator("list_objects_v2").paginate(
            Bucket=BUCKET, Prefix=f"{release}/level2/", Delimiter="/"
        ):
            prefixes.extend(p["Prefix"] for p in page.get("CommonPrefixes", []))
        if not prefixes:
            raise ValueError(f"No planning periods returned for {release}")
        with connection.batch() as batch:
            batch.execute(
                "INSERT INTO spherex_releases(release) VALUES (?) ON CONFLICT DO NOTHING",
                (release,),
            )
            batch.execute(
                """INSERT INTO spherex_partitions(prefix,release)
                SELECT value,? FROM json_each(?) WHERE true ON CONFLICT DO NOTHING""",
                (release, prefixes),
            )
            batch.execute(
                f"UPDATE spherex_releases SET listed_at={NOW} WHERE release=?",
                (release,),
            )


RECORD_COLUMNS = (
    "key",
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
)
# Upserts one JSON array of records. A plain upsert, never `INSERT OR REPLACE`: replacing deletes the row without
# firing its delete trigger, which would leave a stale R*Tree entry.
SAVE_RECORDS = f"""INSERT INTO spherex_observations(scan,partition,{",".join(RECORD_COLUMNS)},metadata)
    SELECT target.scan,target.partition,{",".join(f"r.value->>'{name}'" for name in RECORD_COLUMNS)},
      json(r.value->'metadata')
    FROM json_each(?) r, (SELECT ? AS scan,? AS partition) target WHERE true
    ON CONFLICT(scan,key) DO UPDATE SET
    etag=excluded.etag,bytes=excluded.bytes,detector=excluded.detector,observed_at=excluded.observed_at,
    em_min=excluded.em_min,em_max=excluded.em_max,x=excluded.x,y=excluded.y,z=excluded.z,
    radius=excluded.radius,chord=excluded.chord,metadata=CASE
    WHEN json_extract(excluded.metadata,'$.index_seeded')=1
    AND json_type(spherex_observations.metadata,'$.index_seeded') IS NULL
    AND spherex_observations.etag=excluded.etag THEN json_remove(excluded.metadata,'$.index_seeded')
    ELSE excluded.metadata END"""


def save_records(batch, prefix, scan, records):
    batch.insert_json(
        SAVE_RECORDS,
        [
            {
                **{name: record[name] for name in RECORD_COLUMNS},
                "metadata": record["metadata"],
            }
            for record in records
        ],
        (scan, prefix),
    )


def unchanged(client, connection, prefix, scan):
    """Whether S3 still lists exactly the files of a finished scan, at the same revisions."""
    listed = {
        item["Key"]: item["ETag"]
        for page in client.get_paginator("list_objects_v2").paginate(
            Bucket=BUCKET, Prefix=prefix
        )
        for item in page.get("Contents", [])
        if item["Key"].endswith(".fits")
    }
    indexed = connection.execute(
        "SELECT key,etag FROM spherex_observations WHERE partition=? AND scan=?",
        (prefix, scan),
    )
    return listed == {row["key"]: row["etag"] for row in indexed}


def sync_page(client, connection, partition, workers=8):
    prefix = partition["prefix"]
    scan = partition["scanning"] or str(uuid.uuid4())
    if not partition["scanning"]:
        connection.execute(
            "UPDATE spherex_partitions SET scanning=?,cursor=NULL,error=NULL WHERE prefix=?",
            (scan, prefix),
        )
    published = partition["published_scan"]
    if (
        published
        and published != scan
        and not partition["cursor"]
        and unchanged(client, connection, prefix, published)
    ):
        connection.execute(
            f"UPDATE spherex_partitions SET scanning=NULL,updated_at={NOW},error=NULL WHERE prefix=?",
            (prefix,),
        )
        LOG.info("Confirmed %s: no files changed", prefix)
        return
    options = {"Bucket": BUCKET, "Prefix": prefix, "MaxKeys": 250}
    if partition["cursor"]:
        options["ContinuationToken"] = partition["cursor"]
    page = client.list_objects_v2(**options)
    items = [item for item in page.get("Contents", []) if item["Key"].endswith(".fits")]
    if page.get("IsTruncated") and not page.get("NextContinuationToken"):
        raise ValueError("Truncated S3 page has no continuation token")
    records = []
    fresh = []
    previous = connection.execute(
        """SELECT * FROM spherex_observations WHERE partition=? AND key IN (SELECT value FROM json_each(?))
        ORDER BY (scan=?) DESC""",
        (prefix, [item["Key"] for item in items], scan),
    ).fetchall()
    known = {}
    for record in previous:
        known.setdefault((record["key"], record["etag"]), record)
    for item in items:
        record = known.get((item["Key"], item["ETag"]))
        if record:
            records.append(record)
        else:
            fresh.append(item)
    with ThreadPoolExecutor(max_workers=workers) as executor:
        records.extend(executor.map(lambda item: read_metadata(client, item), fresh))
    if not items and not partition["cursor"]:
        raise ValueError("Empty planning period is not a complete catalog")
    # Enumeration confirms seeded hints still exist; absent hints are removed at completion.
    records = [
        {
            **record,
            "metadata": {
                key: value
                for key, value in record["metadata"].items()
                if key != "index_seeded"
            },
        }
        for record in records
    ]
    with connection.batch() as batch:
        save_records(batch, prefix, scan, records)
        if page.get("IsTruncated"):
            batch.execute(
                f"""UPDATE spherex_partitions SET cursor=?,published_scan=coalesce(published_scan,scanning),
                updated_at={NOW},error=NULL WHERE prefix=?""",
                (page["NextContinuationToken"], prefix),
            )
        else:
            batch.execute(
                f"""UPDATE spherex_partitions SET published_scan=?,scanning=NULL,cursor=NULL,updated_at={NOW},
                error=NULL WHERE prefix=?""",
                (scan, prefix),
            )
            batch.execute(
                """DELETE FROM spherex_observations WHERE partition=?
                AND (scan<>? OR json_extract(metadata,'$.index_seeded')=1)""",
                (prefix, scan),
            )
    LOG.info(
        "Indexed %s: %s objects; complete=%s",
        prefix,
        len(records),
        not page.get("IsTruncated"),
    )


def seed_sources(client, connection, keys, workers=8):
    """Publish verified source hints only into unfinished bootstrap scans."""
    if (
        not isinstance(keys, list)
        or not 1 <= len(keys) <= 1000
        or any(not isinstance(key, str) or not KEY.fullmatch(key) for key in keys)
    ):
        raise ValueError("Provide 1-1,000 verified DR1/QR3 Level 2 S3 keys")
    keys = list(dict.fromkeys(keys))

    def read(key):
        head = client.head_object(Bucket=BUCKET, Key=key)
        return read_metadata(
            client, {"Key": key, "ETag": head["ETag"], "Size": head["ContentLength"]}
        )

    with ThreadPoolExecutor(max_workers=workers) as executor:
        records = list(executor.map(read, keys))
    grouped = {}
    for record in records:
        prefix = "/".join(record["key"].split("/")[:3]) + "/"
        grouped.setdefault(prefix, []).append(record)
    plans = []
    for prefix, rows in grouped.items():
        partition = connection.execute(
            "SELECT * FROM spherex_partitions WHERE prefix=?", (prefix,)
        ).fetchone()
        if not partition:
            raise ValueError("Source planning period has not been listed")
        if (
            partition["published_scan"]
            and partition["published_scan"] != partition["scanning"]
        ):
            raise ValueError("Use a full refresh for an already published partition")
        plans.append((prefix, partition, rows))
    for prefix, partition, rows in plans:
        scan = partition["scanning"] or str(uuid.uuid4())
        rows = [
            {**row, "metadata": {**row["metadata"], "index_seeded": True}}
            for row in rows
        ]
        with connection.batch() as batch:
            # The partition must be as read: this replaces the `FOR UPDATE` row lock.
            batch.guard(
                "EXISTS (SELECT 1 FROM spherex_partitions WHERE prefix=? AND published_scan IS ? AND scanning IS ?)",
                (prefix, partition["published_scan"], partition["scanning"]),
            )
            save_records(batch, prefix, scan, rows)
            # A selected subset is never a completed scan; normal enumeration keeps its cursor.
            batch.execute(
                f"UPDATE spherex_partitions SET published_scan=?,scanning=?,updated_at={NOW},error=NULL WHERE prefix=?",
                (scan, scan, prefix),
            )
    LOG.info(
        "Indexed %s explicit source keys; catalog remains incomplete", len(records)
    )


def next_partition(connection, preferred=None):
    return connection.execute(
        f"""SELECT * FROM spherex_partitions
        WHERE (published_scan IS NULL OR scanning IS NOT NULL OR updated_at<{at("-6 days")})
        AND (error IS NULL OR updated_at IS NULL OR updated_at<{at("-5 minutes")} OR prefix=?)
        ORDER BY (prefix=?) DESC,(error IS NULL) DESC,(scanning IS NOT NULL) DESC,updated_at NULLS FIRST,prefix LIMIT 1""",
        (preferred or "", preferred or ""),
    ).fetchone()


# The join order is fixed so that D1 looks up each key. Left to choose, it reads all 1.6 million observations, and
# D1 then drops every request for a moment. See decision 0127.
PUBLISHED_KEYS = """SELECT o.key FROM json_each(?) k CROSS JOIN spherex_partitions p
    CROSS JOIN spherex_observations o
    WHERE o.scan=p.published_scan AND o.key=k.value AND o.partition=p.prefix"""


def bootstrap_sources(client, connection, workers=8):
    """Verify the example fields before a full archive scan, without preparing images."""
    hints = json.loads(Path(__file__).with_name("benchmark-sources.json").read_text())
    keys = []
    for hint in hints:
        for detector in range(1, 7):
            parts = hint.split("/")
            parts[4] = str(detector)
            parts[5] = re.sub(r"D[1-6]_spx_", f"D{detector}_spx_", parts[5])
            keys.append("/".join(parts))
    known = {row["key"] for row in connection.execute(PUBLISHED_KEYS, (keys,))}
    unfinished = {
        row["prefix"]
        for row in connection.execute(
            "SELECT prefix FROM spherex_partitions WHERE published_scan IS NULL OR scanning=published_scan"
        )
    }
    missing = [
        key
        for key in keys
        if key not in known and "/".join(key.split("/")[:3]) + "/" in unfinished
    ]
    if missing:
        seed_sources(client, connection, missing, workers)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--seconds",
        type=int,
        default=480,
        help="Start no new page after this long; a started page still finishes",
    )
    parser.add_argument("--workers", type=int, default=8, choices=range(1, 17))
    parser.add_argument("--prefix", help="Prioritize a listed planning-period prefix")
    parser.add_argument("--loop", action="store_true")
    parser.add_argument(
        "--sources",
        type=Path,
        help="JSON array of public S3 source keys to bootstrap; never marks a partition complete",
    )
    args = parser.parse_args()
    if args.seconds < 1:
        parser.error("--seconds must be positive")
    if args.sources and (args.loop or args.prefix):
        parser.error(
            "--sources is a one-shot bootstrap; do not combine it with --loop or --prefix"
        )
    logging.basicConfig(level=logging.INFO)
    client = public_s3()
    while True:
        deadline = time.monotonic() + args.seconds
        with (
            connect() as connection,
            lease(connection, "spherex/index", wait=False) as acquired,
        ):
            # The lease excludes overlapping indexers, not public read requests.
            if not acquired:
                raise RuntimeError("Another observation indexer is running")
            list_partitions(client, connection)
            if args.sources:
                seed_sources(
                    client,
                    connection,
                    json.loads(args.sources.read_text()),
                    args.workers,
                )
                return
            try:
                bootstrap_sources(client, connection, args.workers)
            except Exception:
                LOG.exception(
                    "Example metadata bootstrap deferred; continuing the archive scan"
                )
            while time.monotonic() < deadline:
                partition = next_partition(connection, args.prefix)
                if not partition:
                    break
                try:
                    sync_page(client, connection, partition, args.workers)
                except Exception as error:
                    connection.execute(
                        f"UPDATE spherex_partitions SET error=?,updated_at={NOW} WHERE prefix=?",
                        (str(error)[:500], partition["prefix"]),
                    )
                    if not args.loop:
                        raise
                    LOG.exception("Index page failed; checkpoint retained")
                    break
        if not args.loop:
            break
        time.sleep(30)


if __name__ == "__main__":
    main()
