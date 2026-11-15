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
    "status",
    "priority",
    "ranker",
    "anomaly_score",
    "score_iforest",
    "score_lof",
    "score_robust",
    "rank_percentile",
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
RUN_INSERT = """INSERT INTO atlas_candidate_runs (id, request_id, generation_id, algorithm_version,
       ranker, frame_hash, frame_count, status, summary, product_id)
   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"""


def _run_values(
    run: dict[str, Any], generation_id: str, status: str, summary: Any, product_id=None
):
    return (
        run["id"],
        run["request_id"],
        generation_id,
        run["algorithm_version"],
        run["ranker"],
        run["frame_hash"],
        run["frame_count"],
        status,
        Jsonb(finite_json(summary)),
        product_id,
    )


def save_candidate_run(
    connection: Any,
    run: dict[str, Any],
    candidates: list[dict[str, Any]],
    generation_id: str,
    *,
    product_id: str | None = None,
) -> int:
    """Store a detection run with its generation, inside the caller's transaction.

    The candidates are written under a savepoint: if they cannot be stored, the generation still
    commits and the run is recorded as failed instead of appearing to have found nothing.
    """
    from uuid import uuid4

    seen: set[str] = set()
    placeholders = ", ".join(["%s"] * (len(CANDIDATE_COLUMNS) + 3))
    columns = ", ".join(("id", "run_id", *CANDIDATE_COLUMNS, "evidence"))
    try:
        with connection.transaction():
            connection.execute(
                RUN_INSERT,
                _run_values(
                    run, generation_id, run["status"], run["summary"], product_id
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
    except Exception as error:
        if connection.closed or product_id is not None:
            raise
        summary = {
            **run["summary"],
            "reason": "error",
            "message": f"Candidates could not be stored ({type(error).__name__}). The imagery is unaffected.",
        }
        connection.execute(
            RUN_INSERT, _run_values(run, generation_id, "failed", summary)
        )
        return 0
    return len(seen)
