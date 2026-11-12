"""Complete, bounded SIA discovery, including late archive releases."""

import io
import logging
import re
from datetime import UTC, datetime
from typing import Any
from xml.etree import ElementTree

import numpy as np
from astropy.io.votable import parse_single_table
from astropy.time import Time
from inspect_fits import cloud_location, request_bytes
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
    width = region["size_deg"]
    actual = (
        round(width * 3600 / region["pixel_scale_arcsec"])
        * region["pixel_scale_arcsec"]
        / 3600
    )
    width = max(width, actual)
    data = request_bytes(
        "https://irsa.ipac.caltech.edu/SIA",
        {
            "BAND": f"{wavelength['min_um'] * 1e-6} {wavelength['max_um'] * 1e-6}",
            "COLLECTION": region["collection"],
            "MAXREC": region.get("_request_limit", SOURCE_LIMIT) + 1,
            "POS": f"CIRCLE {region['ra']} {region['dec']} {width / 2**0.5}",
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
        raise WorkLimit("observations")
    table = parse_single_table(io.BytesIO(data)).to_table(use_names_over_ids=True)
    rows = [{key: json_value(row[key]) for key in table.colnames} for row in table]
    if len(rows) > region.get("_request_limit", SOURCE_LIMIT):
        raise WorkLimit("observations")
    return rows


def discover(region, wavelength):
    rows = []
    start = region["start"]
    while start < region["end"]:
        month = datetime(
            start.year + (start.month == 12), start.month % 12 + 1, 1, tzinfo=UTC
        )
        end = min(month, region["end"])
        logging.getLogger(__name__).info(
            "Discovering %s/%s: %s to %s",
            region["id"],
            wavelength["id"],
            start.date(),
            end.date(),
        )
        rows.extend(query_window(region, wavelength, start, end))
        start = end
    products: dict[tuple[str, str], dict[str, Any]] = {}
    for row in rows:
        url = row.get("access_url")
        if not url or row.get("access_format") not in (
            "image/fits",
            "application/fits",
            "application/x-fits",
        ):
            raise ValueError("SIA product is missing a supported FITS URL")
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
                f"SIA identity missing: url={url}, id={source_id}, observation={row.get('obs_id')}, detector={row.get('energy_bandpassname')}"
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
