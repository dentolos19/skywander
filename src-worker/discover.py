"""Bounded live IRSA discovery with a published S3 metadata index fallback."""

import io
import logging
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC
from typing import Any, cast
from xml.etree import ElementTree

import numpy as np
import requests
from astropy.io.votable import parse_single_table
from astropy.time import Time
from inspect_fits import cloud_location
from region_budget import SOURCE_LIMIT, WorkLimit
from urllib3.util import Timeout

SIA_DEADLINE_SECONDS = 30
SIA_CONNECT_TIMEOUT_SECONDS = 5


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


def indexed_window(region, wavelength, start, end):
    """Read only published S3 metadata from our database, never a live IRSA service."""
    import os

    from database import connect

    collection = region["collection"]
    releases = (
        ["dr1", "qr3"]
        if collection == "spherex_dr1_qr3"
        else [collection.removeprefix("spherex_").removesuffix("_deep")]
    )
    if not releases or any(release not in ("dr1", "qr3") for release in releases):
        raise ValueError("Unsupported observation release")
    limit = region.get("_request_limit", SOURCE_LIMIT)
    with connect(os.environ["DATABASE_URL"]) as connection:
        status = connection.execute("SELECT * FROM spherex_index_status()").fetchone()
        rows = connection.execute(
            """SELECT metadata,etag,scan FROM spherex_search(%s,%s,%s,%s,%s,%s,%s,%s)
            ORDER BY observed_at,key LIMIT %s""",
            (
                region["ra"],
                region["dec"],
                region["size_deg"] / 2**0.5,
                start,
                end,
                wavelength["min_um"],
                wavelength["max_um"],
                releases,
                limit + 1,
            ),
        ).fetchall()
    if len(rows) > limit:
        raise WorkLimit("observations")
    if not rows and not status["complete"]:
        raise RuntimeError(
            "The observation index is still building or needs refresh. No indexed observations match yet; this does not establish absent coverage."
        )
    return [
        {
            **row["metadata"],
            "discovery_source": "index",
            "index_etag": row["etag"],
            "index_scan": str(row["scan"]),
            "index_complete": status["complete"],
        }
        for row in rows
    ]


def live_window(region, wavelength, start, end):
    collection = region["collection"]
    releases = (
        ("dr1", "qr3")
        if collection == "spherex_dr1_qr3"
        else (collection.removeprefix("spherex_").removesuffix("_deep"),)
    )
    if any(release not in ("dr1", "qr3") for release in releases):
        raise ValueError("Unsupported observation release")
    limit = region.get("_request_limit", SOURCE_LIMIT)
    deadline = time.monotonic() + SIA_DEADLINE_SECONDS

    def read(collection):
        params = {
            "BAND": f"{wavelength['min_um'] * 1e-6} {wavelength['max_um'] * 1e-6}",
            "COLLECTION": collection,
            "MAXREC": limit + 1,
            "POS": f"CIRCLE {region['ra']} {region['dec']} {region['size_deg'] / 2**0.5}",
            "TIME": f"{Time(start).mjd} {Time(end).mjd}",
        }
        with requests.get(
            "https://irsa.ipac.caltech.edu/SIA",
            params=params,
            headers={"Accept-Encoding": "identity"},
            stream=True,
            # shortcut: Socket waits can outlast the deadline; use cancellable I/O if a hard cutoff becomes necessary.
            timeout=cast(
                Any,
                Timeout(
                    total=SIA_DEADLINE_SECONDS,
                    connect=SIA_CONNECT_TIMEOUT_SECONDS,
                    read=SIA_DEADLINE_SECONDS,
                ),
            ),
            allow_redirects=False,
        ) as response:
            if time.monotonic() >= deadline:
                raise ValueError("IRSA response exceeded its deadline")
            response.raise_for_status()
            if response.status_code != 200:
                raise ValueError("Invalid IRSA status")
            if response.headers.get(
                "Content-Encoding", "identity"
            ).strip().lower() not in ("", "identity"):
                raise ValueError("Unexpected IRSA content encoding")
            chunks, total = [], 0
            # read1 returns available bytes instead of waiting for a full 64 KiB chunk.
            while chunk := response.raw.read1(65536, decode_content=False):
                total += len(chunk)
                if time.monotonic() >= deadline or total > 16 * 1024 * 1024:
                    raise ValueError(
                        "IRSA response exceeded its deadline or size limit"
                    )
                chunks.append(chunk)
            if time.monotonic() >= deadline:
                raise ValueError("IRSA response exceeded its deadline")
        data = b"".join(chunks)
        root = ElementTree.fromstring(data)
        statuses = [
            n.get("value")
            for n in root.iter()
            if n.tag.rsplit("}", 1)[-1] == "INFO" and n.get("name") == "QUERY_STATUS"
        ]
        if "OVERFLOW" in statuses:
            raise WorkLimit("observations")
        if not statuses or any(status != "OK" for status in statuses):
            raise ValueError("Invalid IRSA query result")
        table = parse_single_table(io.BytesIO(data)).to_table(use_names_over_ids=True)
        required = {
            "access_url",
            "access_format",
            "cloud_access",
            "obs_id",
            "energy_bandpassname",
            "t_min",
        }
        if not required.issubset(table.colnames):
            raise ValueError("Missing IRSA source columns")
        rows = []
        for record in table:
            row = {key: json_value(record[key]) for key in table.colnames}
            uri = cloud_location(row["cloud_access"], row["access_url"])
            if not re.search(r"/l2b(?:_retry)?-v\d+-\d{4}-\d+/", uri):
                raise ValueError("Invalid IRSA processing revision")
            if (
                not row["obs_id"]
                or not row["energy_bandpassname"]
                or not np.isfinite(float(row["t_min"]))
                or row["access_format"]
                not in ("image/fits", "application/fits", "application/x-fits")
            ):
                raise ValueError("Invalid IRSA source metadata")
            rows.append({**row, "obs_publisher_did": uri, "discovery_source": "irsa"})
        if len(rows) > limit:
            raise WorkLimit("observations")
        return rows

    collections = [
        "spherex_" + release + suffix
        for release in releases
        for suffix in ("", "_deep")
    ]
    with ThreadPoolExecutor(max_workers=len(collections)) as executor:
        futures = [executor.submit(read, collection) for collection in collections]
        groups, failure = [], None
        for future in futures:
            try:
                groups.append(future.result())
            except WorkLimit:
                raise
            except Exception as error:  # noqa: BLE001
                # Other collections may still report a hard work limit.
                if failure is None:
                    failure = error
        if failure is not None:
            raise failure
    unique = {row["obs_publisher_did"]: row for group in groups for row in group}
    if len(unique) > limit:
        raise WorkLimit("observations")
    return list(unique.values())


def query_window(region, wavelength, start, end):
    try:
        return live_window(region, wavelength, start, end)
    except WorkLimit:
        raise
    except Exception:
        logging.getLogger(__name__).warning(
            "IRSA discovery unavailable; using the observation index", exc_info=True
        )
        return indexed_window(region, wavelength, start, end)


def discover(region, wavelength):
    logging.getLogger(__name__).info(
        "Discovering %s/%s: %s to %s",
        region["id"],
        wavelength["id"],
        region["start"],
        region["end"],
    )
    rows = query_window(region, wavelength, region["start"], region["end"])
    products: dict[tuple[str, str], dict[str, Any]] = {}
    for row in rows:
        url = row.get("access_url")
        if not url or row.get("access_format") not in (
            "image/fits",
            "application/fits",
            "application/x-fits",
        ):
            raise ValueError("Indexed product is missing a supported FITS URL")
        uri = cloud_location(row.get("cloud_access"), url)
        version = re.search(r"/(l2b(?:_retry)?-v(\d+)-(\d{4})-(\d+))/", url)
        source_id = row.get("obs_publisher_did")
        if (
            not version
            or not source_id
            or not row.get("obs_id")
            or not row.get("energy_bandpassname")
        ):
            raise ValueError(
                f"Indexed identity missing: url={url}, id={source_id}, observation={row.get('obs_id')}, detector={row.get('energy_bandpassname')}"
            )
        observed_at = Time(float(row["t_min"]), format="mjd", scale="utc").to_datetime(
            timezone=UTC
        )
        if not region["start"] <= observed_at < region["end"]:
            continue
        key = (source_id, version.group(1))
        previous = products.get(key)
        if (
            previous
            and cloud_location(
                previous["source_metadata"].get("cloud_access"), previous["source_url"]
            )
            != uri
        ):
            raise ValueError("Conflicting FITS sources share an observation identity")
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
