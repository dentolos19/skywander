"""Queries over the SPHEREx observation index, formerly the `spherex_search` and `spherex_index_status` functions."""

import math
from datetime import datetime
from typing import Any

from database import Database, at

INDEX_STATUS = f"""SELECT (SELECT count(*)=2 FROM spherex_releases WHERE listed_at>{at("-7 days")})
    AND count(*)>0 AND coalesce(min(published_scan IS NOT NULL AND scanning IS NULL
      AND updated_at>{at("-7 days")}),0) AS complete,
  coalesce(sum(published_scan IS NOT NULL),0) AS published,count(*) AS partitions,
  strftime('%Y-%m-%dT%H:%M:%SZ',min(updated_at)) AS updated_at
  FROM spherex_partitions"""


def index_status(connection: Database) -> dict[str, Any]:
    status = connection.execute(INDEX_STATUS).fetchone() or {}
    return {**status, "complete": bool(status.get("complete"))}


def search(
    ra: float,
    dec: float,
    radius: float,
    start: datetime | None,
    end: datetime | None,
    low: float,
    high: float,
    releases: list[str],
) -> tuple[str, list[Any]]:
    """The FROM clause and parameters for observations whose footprint meets a sky circle.

    The R*Tree prefilters unit-sphere bounding boxes; the dot product then keeps footprint circles that meet the
    query circle, as the former Postgres function did.
    """
    x = math.cos(math.radians(dec)) * math.cos(math.radians(ra))
    y = math.cos(math.radians(dec)) * math.sin(math.radians(ra))
    z = math.sin(math.radians(dec))
    chord = 2 * math.sin(math.radians(radius) / 2)
    clause = """spherex_observations o
      JOIN spherex_observation_bounds b ON b.id=o.id
      JOIN spherex_partitions p ON p.prefix=o.partition AND p.published_scan=o.scan
      WHERE p.release IN (SELECT value FROM json_each(?)) AND ? BETWEEN 0 AND 2
      AND b.min_x<=? AND b.max_x>=? AND b.min_y<=? AND b.max_y>=? AND b.min_z<=? AND b.max_z>=?
      AND o.x*?+o.y*?+o.z*?>=cos(radians(o.radius+?))-1e-12
      AND (? IS NULL OR o.observed_at>=?) AND (? IS NULL OR o.observed_at<?)
      AND o.em_min<=? AND o.em_max>=?"""
    params = [
        releases,
        radius,
        x + chord,
        x - chord,
        y + chord,
        y - chord,
        z + chord,
        z - chord,
        x,
        y,
        z,
        radius,
        start,
        start,
        end,
        end,
        high,
        low,
    ]
    return clause, params
