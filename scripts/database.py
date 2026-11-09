"""Postgres catalog publication and per-group processing locks."""

import hashlib
import math
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from threading import Event
from typing import Any

from psycopg import OperationalError
from psycopg.conninfo import conninfo_to_dict, make_conninfo
from psycopg.errors import InFailedSqlTransaction
from psycopg.pq import TransactionStatus
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

KEEPALIVE_INTERVAL = 30


@contextmanager
def keep_alive(connection):
    stop = Event()

    def heartbeat():
        while not stop.wait(KEEPALIVE_INTERVAL):
            if connection.info.transaction_status != TransactionStatus.IDLE:
                continue
            try:
                with connection.execute("SELECT 1"):
                    pass
            except InFailedSqlTransaction:
                # The processing thread owns transaction rollback.
                continue
            except OperationalError:
                # Reconnecting would lose the session's publication locks.
                connection.close()
                raise

    with ThreadPoolExecutor(max_workers=1) as executor:
        task = executor.submit(heartbeat)
        try:
            yield
        finally:
            stop.set()
    task.result()


@contextmanager
def group_lock(connection, grid_id):
    key = int.from_bytes(
        hashlib.sha256(grid_id.encode()).digest()[:8], "big", signed=True
    )
    connection.execute("SELECT pg_advisory_lock(%s)", (key,))
    try:
        yield
    finally:
        if not connection.closed:
            connection.execute("SELECT pg_advisory_unlock(%s)", (key,))


def existing_ids(connection, grid_id):
    return {
        str(row["id"])
        for row in connection.execute(
            "SELECT id FROM atlas_observations WHERE grid_id = %s", (grid_id,)
        )
    }


def reference_row(connection, grid_id):
    return connection.execute(
        "SELECT * FROM atlas_observations WHERE grid_id = %s AND status = 'published' ORDER BY created_at, id LIMIT 1",
        (grid_id,),
    ).fetchone()


def published_frames(connection, grid_id):
    return connection.execute(
        "SELECT id, aligned_key, metadata->'quality'->'registration_shift_pixels' AS shift FROM atlas_observations WHERE grid_id = %s AND status = 'published' ORDER BY (metadata->'quality'->>'registration_order')::bigint NULLS FIRST, created_at, id",
        (grid_id,),
    ).fetchall()


def waiting_ids(connection: Any, grid_id: str) -> set[str]:
    return {
        str(row["id"])
        for row in connection.execute(
            """SELECT id FROM atlas_frame_retries WHERE grid_id = %s AND coverage_count >=
            (SELECT count(*) FROM atlas_observations WHERE grid_id = %s AND status = 'published')""",
            (grid_id, grid_id),
        )
    }


def defer_frame(connection: Any, grid_id: str, frame_id: str) -> None:
    connection.execute(
        """INSERT INTO atlas_frame_retries (id, grid_id, coverage_count)
        SELECT %s, %s, count(*) FROM atlas_observations WHERE grid_id = %s AND status = 'published'
        ON CONFLICT (id) DO UPDATE SET coverage_count = EXCLUDED.coverage_count""",
        (frame_id, grid_id, grid_id),
    )


def save_row(
    connection, product, region, wavelength, metadata, keys=None, rejection=None
):
    keys = keys or {}
    revision = product["revision"]
    order = revision[0] * 10_000_000 + revision[1] * 1000 + revision[2]
    with connection.transaction():
        connection.execute(
            """
            INSERT INTO atlas_observations (id, region_id, grid_id, freq, observed_at, observation_id, source_id, detector,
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

    host = conninfo_to_dict(url).get("host", "")
    if (
        isinstance(host, str)
        and host.partition(".")[0].endswith("-pooler")
        and host.endswith(".neon.tech")
    ):
        # Session advisory locks require Neon's direct endpoint.
        url = make_conninfo(url, host=host.replace("-pooler.", ".", 1))
    return psycopg.Connection[dict].connect(url, autocommit=True, row_factory=dict_row)


def preferred_frames(connection: Any, grid_id: str) -> list[dict[str, Any]]:
    """Published frames in time order, preferring the newest processing revision of each source."""
    return connection.execute(
        """SELECT * FROM (
             SELECT DISTINCT ON (source_id) id, observed_at, aligned_key, source_key, metadata
             FROM atlas_observations WHERE grid_id = %s AND status = 'published'
             ORDER BY source_id, processing_order DESC, created_at DESC, id DESC
           ) preferred ORDER BY observed_at, id""",
        (grid_id,),
    ).fetchall()


def latest_candidate_hash(connection: Any, grid_id: str) -> str | None:
    row = connection.execute(
        """SELECT frame_hash FROM atlas_candidate_runs
           WHERE grid_id = %s AND status = 'complete' ORDER BY created_at DESC LIMIT 1""",
        (grid_id,),
    ).fetchone()
    return row["frame_hash"] if row else None


def finite_json(value: Any) -> Any:
    """JSON has no NaN or infinity; store them as null."""
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, dict):
        return {key: finite_json(item) for key, item in value.items()}
    if isinstance(value, list | tuple):
        return [finite_json(item) for item in value]
    return value


CANDIDATE_COLUMNS = (
    "candidate_key",
    "region_id",
    "grid_id",
    "status",
    "priority",
    "ranker",
    "anomaly_score",
    "score_iforest",
    "score_lof",
    "score_robust",
    "motion_significance",
    "chi2_dof",
    "detection_count",
    "reference_ra",
    "reference_dec",
    "reference_epoch",
    "vx_arcsec_hr",
    "vy_arcsec_hr",
    "speed_arcsec_hr",
)


def save_candidate_run(
    connection: Any, run: dict[str, Any], candidates: list[dict[str, Any]]
) -> int:
    """One transaction per run: a failure leaves earlier runs and every snapshot untouched."""
    from uuid import uuid4

    seen: set[str] = set()
    placeholders = ", ".join(["%s"] * (len(CANDIDATE_COLUMNS) + 3))
    columns = ", ".join(("id", "run_id", *CANDIDATE_COLUMNS, "evidence"))
    with connection.transaction():
        connection.execute(
            """INSERT INTO atlas_candidate_runs (id, region_id, grid_id, algorithm_version, ranker,
                   frame_hash, frame_count, status, summary)
               VALUES (%s, %s, %s, %s, %s, %s, %s, 'complete', %s)""",
            (
                run["id"],
                run["region_id"],
                run["grid_id"],
                run["algorithm_version"],
                run["ranker"],
                run["frame_hash"],
                run["frame_count"],
                Jsonb(finite_json(run["summary"])),
            ),
        )
        for item in candidates:
            if item["candidate_key"] in seen:
                continue
            seen.add(item["candidate_key"])
            connection.execute(
                f"INSERT INTO atlas_candidates ({columns}) VALUES ({placeholders})",
                (
                    str(uuid4()),
                    run["id"],
                    *(item[name] for name in CANDIDATE_COLUMNS),
                    Jsonb(finite_json(item["evidence"])),
                ),
            )
    return len(seen)


def record_failed_candidate_run(
    connection: Any, run: dict[str, Any], error: str
) -> None:
    connection.execute(
        """INSERT INTO atlas_candidate_runs (id, region_id, grid_id, algorithm_version, ranker,
               frame_hash, frame_count, status, summary)
           VALUES (%s, %s, %s, %s, %s, %s, %s, 'failed', %s)""",
        (
            run["id"],
            run["region_id"],
            run["grid_id"],
            run["algorithm_version"],
            run["ranker"],
            run["frame_hash"],
            run["frame_count"],
            Jsonb({"error": error[:500]}),
        ),
    )
