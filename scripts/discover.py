"""Complete, bounded SIA discovery, including late archive releases."""

import hashlib
import io
import json
import logging
import re
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import UTC, datetime
from xml.etree import ElementTree

import numpy as np
from astropy.io.votable import parse_single_table
from astropy.time import Time
from inspect_fits import cloud_location, request_bytes
from psycopg.types.json import Jsonb

discovery_connection = ContextVar("discovery_connection", default=None)


@contextmanager
def discovery_session(connection):
    token = discovery_connection.set(connection)
    try:
        yield
    finally:
        discovery_connection.reset(token)


def json_value(value):
    if isinstance(value, (list, tuple)):
        return [json_value(item) for item in value]
    if isinstance(value, dict):
        return {key: json_value(item) for key, item in value.items()}
    if np.ma.is_masked(value):
        return None
    if isinstance(value, np.ndarray):
        return [json_value(item) for item in value.tolist()]
    if isinstance(value, np.generic):
        return json_value(value.item())
    if isinstance(value, float) and not np.isfinite(value):
        return None
    if isinstance(value, bytes):
        return value.decode("utf-8")
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return str(value)


def query_window(region, wavelength, start, end):
    connection = discovery_connection.get()
    identity = hashlib.sha256(
        json.dumps(
            [
                region["collection"],
                region["ra"],
                region["dec"],
                region["size_deg"],
                wavelength["min_um"],
                wavelength["max_um"],
                start.isoformat(),
                end.isoformat(),
            ]
        ).encode()
    ).hexdigest()
    if connection is not None:
        previous = connection.execute(
            "SELECT rows FROM atlas_discovery_windows WHERE id=%s AND fetched_at > now() - interval '24 hours'",
            (identity,),
        ).fetchone()
        if previous:
            return previous["rows"]
    data = request_bytes(
        "https://irsa.ipac.caltech.edu/SIA",
        {
            "BAND": f"{wavelength['min_um'] * 1e-6} {wavelength['max_um'] * 1e-6}",
            "COLLECTION": region["collection"],
            "MAXREC": 1000,
            "POS": f"CIRCLE {region['ra']} {region['dec']} {region['size_deg'] / 2**0.5}",
            "TIME": f"{Time(start).mjd} {Time(end).mjd}",
        },
        limit=16 * 1024 * 1024,
    )
    root = ElementTree.fromstring(data)
    statuses = [
        node.get("value")
        for node in root.iter()
        if node.tag.rsplit("}", 1)[-1] == "INFO" and node.get("name") == "QUERY_STATUS"
    ]
    if "ERROR" in statuses or not statuses:
        raise RuntimeError("IRSA returned an invalid SIA query result")
    if "OVERFLOW" in statuses:
        if (end - start).total_seconds() <= 1:
            raise RuntimeError(
                "SIA overflow cannot be resolved within a one-second window"
            )
        middle = start + (end - start) / 2
        return query_window(region, wavelength, start, middle) + query_window(
            region, wavelength, middle, end
        )
    table = parse_single_table(io.BytesIO(data)).to_table(use_names_over_ids=True)
    rows = [{key: json_value(row[key]) for key in table.colnames} for row in table]
    if connection is not None:
        connection.execute(
            "INSERT INTO atlas_discovery_windows (id,rows) VALUES (%s,%s) ON CONFLICT(id) DO UPDATE SET rows=EXCLUDED.rows,fetched_at=now()",
            (identity, Jsonb(rows)),
        )
    return rows


def discover(region, wavelength):
    rows = []
    start = region["start"]
    while start < region["end"]:
        month = datetime(
            start.year + (start.month == 12), start.month % 12 + 1, 1, tzinfo=UTC
        )
        end = min(month, region["end"])
        logging.getLogger("run").info(
            "Discovering %s/%s: %s to %s",
            region["id"],
            wavelength["id"],
            start.date(),
            end.date(),
        )
        rows.extend(query_window(region, wavelength, start, end))
        start = end
    products = {}
    for row in rows:
        url = row.get("access_url")
        if not url or row.get("access_format") not in (
            "image/fits",
            "application/fits",
            "application/x-fits",
        ):
            raise ValueError("SIA product is missing a supported FITS URL")
        cloud_location(row.get("cloud_access"), url)
        version = re.search(r"/(l2b(?:_retry)?-v(\d+)-(\d{4})-(\d+))/", url)
        source_id = row.get("obs_publisher_did")
        if (
            not version
            or not source_id
            or not row.get("obs_id")
            or not row.get("energy_bandpassname")
        ):
            raise ValueError(
                f"SIA identity missing: url={url}, id={source_id}, observation={row.get('obs_id')}, detector={row.get('energy_bandpassname')}"
            )
        observed_at = Time(float(row["t_min"]), format="mjd", scale="utc").to_datetime(
            timezone=UTC
        )
        if not region["start"] <= observed_at < region["end"]:
            continue
        key = (source_id, version.group(1))
        products[key] = {
            "source_id": source_id,
            "observation_id": row["obs_id"],
            "detector": row["energy_bandpassname"],
            "source_url": url,
            "processing_version": version.group(1),
            "revision": [int(version.group(i)) for i in (2, 3, 4)],
            "observed_at": observed_at,
            "source_metadata": row,
        }
    return sorted(
        products.values(),
        key=lambda product: (
            product["observed_at"],
            product["source_id"],
            product["revision"],
        ),
    )
