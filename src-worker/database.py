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
