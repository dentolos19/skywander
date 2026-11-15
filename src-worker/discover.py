"""Bounded discovery from the published S3 observation metadata index."""

import logging
import re
from datetime import UTC
from typing import Any

import numpy as np
from astropy.time import Time
from inspect_fits import cloud_location
from region_budget import SOURCE_LIMIT, WorkLimit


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
            "index_etag": row["etag"],
            "index_scan": str(row["scan"]),
            "index_complete": status["complete"],
        }
        for row in rows
    ]


def discover(region, wavelength):
    logging.getLogger(__name__).info(
        "Discovering indexed %s/%s: %s to %s",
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
