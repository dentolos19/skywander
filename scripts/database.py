"""Postgres catalog publication and per-group processing locks."""

import hashlib
from contextlib import contextmanager

from psycopg.rows import dict_row
from psycopg.types.json import Jsonb


@contextmanager
def group_lock(connection, grid_id):
    key = int.from_bytes(hashlib.sha256(grid_id.encode()).digest()[:8], "big", signed=True)
    connection.execute("SELECT pg_advisory_lock(%s)", (key,))
    try:
        yield
    finally:
        connection.execute("SELECT pg_advisory_unlock(%s)", (key,))


def existing_ids(connection, grid_id):
    return {str(row["id"]) for row in connection.execute("SELECT id FROM sky WHERE grid_id = %s", (grid_id,))}


def reference_row(connection, grid_id):
    return connection.execute(
        "SELECT * FROM sky WHERE grid_id = %s AND status = 'published' ORDER BY created_at, id LIMIT 1", (grid_id,)
    ).fetchone()


def save_row(connection, product, region, wavelength, metadata, keys=None, rejection=None):
    keys = keys or {}
    revision = product["revision"]
    order = revision[0] * 10_000_000 + revision[1] * 1000 + revision[2]
    with connection.transaction():
        connection.execute(
            """
            INSERT INTO sky (id, region_id, grid_id, freq, observed_at, observation_id, source_id, detector,
                             collection, processing_version, processing_order, status, source_url,
                             source_key, aligned_key, preview_key, metadata, rejection_reason)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (id) DO NOTHING
        """,
            (
                product["id"],
                region["id"],
                wavelength["grid_id"],
                wavelength["id"],
                product["observed_at"],
                product["observation_id"],
                product["source_id"],
                product["detector"],
                region["collection"],
                product["processing_version"],
                order,
                "rejected" if rejection else "published",
                product["source_url"],
                keys.get("source"),
                keys.get("aligned"),
                keys.get("preview"),
                Jsonb(metadata),
                rejection,
            ),
        )


def connect(url):
    import psycopg

    return psycopg.Connection[dict].connect(url, autocommit=True, row_factory=dict_row)
