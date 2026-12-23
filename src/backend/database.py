"""Catalog access through the Worker's data bridge, with leases in place of Postgres locks.

The container cannot use D1 directly, so it sends SQL to the Worker at `SKYWANDER_DATA_URL` (decision 0112). D1 runs
one statement at a time and has no interactive transactions: read with `execute`, and write several statements
atomically with `batch`. Rows decode like psycopg's did: JSON objects and arrays become Python values and catalog
timestamps become aware datetimes.
"""

import json
import math
import os
import re
import sqlite3
import threading
import time
from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID, uuid4

import requests

NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')"
TIMESTAMP = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z")
MODIFIER = re.compile(r"[+-]\d{1,7} (?:seconds|minutes|hours|days)")
LEASE_SECONDS = 90
RENEW_SECONDS = 30
# D1 limits a bound value to 2 MB; bulk rows travel as one JSON array per statement.
JSON_CHUNK_BYTES = 1_000_000


def at(modifier: str) -> str:
    """SQL for the current UTC time shifted by a modifier such as `-30 seconds`."""
    if not MODIFIER.fullmatch(modifier):
        raise ValueError("Invalid time modifier")
    return f"strftime('%Y-%m-%dT%H:%M:%fZ','now','{modifier}')"


def merge(column: str, values: dict[str, Any]) -> tuple[str, list[Any]]:
    """SQL and parameters that replace top-level keys of a JSON object column, like Postgres's `jsonb ||`."""
    if not values:
        return column, []
    parts: list[str] = []
    params: list[Any] = []
    for key, value in values.items():
        parts.append("?,json(?)")
        params += [
            "$." + json.dumps(key),
            json.dumps(finite_json(value), allow_nan=False),
        ]
    return f"json_set({column},{','.join(parts)})", params


def timestamp(value: datetime) -> str:
    """The catalog's timestamp text: UTC ISO 8601 with milliseconds."""
    if value.tzinfo is None:
        raise ValueError("Catalog timestamps must be timezone-aware")
    return (
        value.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    )


class DataError(RuntimeError):
    """The data bridge could not be reached or answered unsuccessfully."""


class SqlError(DataError):
    """The database rejected a statement; nothing in its batch was applied."""


def finite_json(value: Any) -> Any:
    """JSON has no NaN or infinity; store them as null."""
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, dict):
        return {key: finite_json(item) for key, item in value.items()}
    if isinstance(value, list | tuple):
        return [finite_json(item) for item in value]
    return value


def bind(value: Any) -> Any:
    if value is None or isinstance(value, bool | int | str):
        return value
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError("SQL parameters must be finite")
        return value
    if isinstance(value, datetime):
        return timestamp(value)
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, dict | list | tuple):
        return json.dumps(value, allow_nan=False, separators=(",", ":"))
    raise TypeError(f"Unsupported SQL parameter: {type(value).__name__}")


def _json_default(value: Any) -> Any:
    if isinstance(value, datetime):
        return timestamp(value)
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, UUID):
        return str(value)
    raise TypeError(f"Unsupported JSON value: {type(value).__name__}")


def json_chunks(rows: Sequence[dict[str, Any]]) -> Iterator[str]:
    """Yield JSON arrays of `rows`, each at most about `JSON_CHUNK_BYTES`, for statements that read `json_each(?)`."""
    chunk: list[str] = []
    size = 0
    for row in rows:
        text = json.dumps(
            finite_json(row),
            allow_nan=False,
            separators=(",", ":"),
            default=_json_default,
        )
        if chunk and size + len(text) > JSON_CHUNK_BYTES:
            yield "[" + ",".join(chunk) + "]"
            chunk, size = [], 0
        chunk.append(text)
        size += len(text) + 1
    if chunk:
        yield "[" + ",".join(chunk) + "]"


def decode(value: Any) -> Any:
    if not isinstance(value, str):
        return value
    if value[:1] in ("{", "["):
        try:
            return json.loads(value)
        except ValueError:
            return value
    if TIMESTAMP.fullmatch(value):
        return datetime.fromisoformat(value)
    return value


@dataclass(frozen=True)
class Statement:
    sql: str
    params: Sequence[Any] = ()

    def payload(self):
        return {"sql": self.sql, "params": [bind(value) for value in self.params]}


class Result:
    def __init__(self, rows: list[dict[str, Any]], changes: int):
        self.rows = [{key: decode(value) for key, value in row.items()} for row in rows]
        self.rowcount = changes

    def fetchone(self):
        return self.rows[0] if self.rows else None

    def fetchall(self):
        return list(self.rows)

    def __iter__(self) -> Iterator[dict[str, Any]]:
        return iter(self.rows)

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False


class Bridge:
    """The Worker's data bridge over HTTP."""

    def __init__(self, url: str):
        self.url = url.rstrip("/")
        self._local = threading.local()

    @property
    def session(self) -> requests.Session:
        session = getattr(self._local, "session", None)
        if session is None:
            session = self._local.session = requests.Session()
        return session

    def request(self, method: str, path: str, **kwargs) -> requests.Response:
        try:
            response = self.session.request(
                method, f"{self.url}/{path}", timeout=(15, 120), **kwargs
            )
        except requests.RequestException as error:
            raise DataError(
                f"The data bridge is unreachable ({type(error).__name__})"
            ) from error
        return response

    def _sql(self, path: str, body: dict[str, Any]) -> dict[str, Any]:
        response = self.request("POST", path, json=body)
        if response.status_code == 500:
            raise SqlError(response.json().get("error", "The statement failed"))
        if not response.ok:
            raise DataError(f"The data bridge answered HTTP {response.status_code}")
        return response.json()

    def all(self, statement: Statement):
        result = self._sql("query", statement.payload())
        return result["rows"], result["changes"]

    def batch(self, statements: Sequence[Statement]):
        result = self._sql(
            "batch", {"statements": [statement.payload() for statement in statements]}
        )
        return [(item["rows"], item["changes"]) for item in result["results"]]


class Local:
    """A SQLite file standing in for D1 in tests and offline tools."""

    def __init__(self, path: str):
        self.connection = sqlite3.connect(
            path, check_same_thread=False, isolation_level=None
        )
        self.connection.row_factory = sqlite3.Row
        # D1 enforces foreign keys.
        self.connection.execute("PRAGMA foreign_keys=ON")
        self._lock = threading.Lock()

    def _run(self, statement: Statement):
        before = self.connection.total_changes
        cursor = self.connection.execute(
            statement.sql, [bind(value) for value in statement.params]
        )
        rows = [dict(row) for row in cursor.fetchall()]
        return rows, self.connection.total_changes - before

    def all(self, statement: Statement):
        with self._lock:
            try:
                return self._run(statement)
            except sqlite3.Error as error:
                raise SqlError(str(error)) from error

    def batch(self, statements: Sequence[Statement]):
        with self._lock:
            self.connection.execute("BEGIN")
            try:
                results = [self._run(statement) for statement in statements]
            except sqlite3.Error as error:
                self.connection.execute("ROLLBACK")
                raise SqlError(str(error)) from error
            self.connection.execute("COMMIT")
            return results

    def close(self):
        self.connection.close()


class Batch:
    """Statements applied together, in order, when the `with connection.batch()` block exits."""

    def __init__(self):
        self.statements: list[Statement] = []
        self.results: list[Result] = []
        # Called when the batch fails, to raise a specific error such as a lost lease instead of the SQL error.
        self.explain: list[Callable[[], None]] = []

    def execute(self, sql: str, params: Sequence[Any] = ()) -> int:
        """Queue a statement and return its index in `results`."""
        self.statements.append(Statement(sql, tuple(params)))
        return len(self.statements) - 1

    def guard(self, condition: str, params: Sequence[Any] = ()):
        """Abort the whole batch unless `condition` holds when the batch runs.

        SQLite has no `RAISE` outside triggers, so a failed condition passes invalid text to `json()`; the SQL
        error rolls the batch back. This replaces Postgres's `SELECT ... FOR UPDATE` fences.
        """
        self.execute(
            f"SELECT json(CASE WHEN ({condition}) THEN '1' ELSE 'guard failed' END) AS held",
            params,
        )

    def insert_json(
        self, sql: str, rows: Sequence[dict[str, Any]], params: Sequence[Any] = ()
    ):
        """Queue `sql` once per chunk of `rows`; it reads the chunk as `json_each(?)` through its first parameter."""
        for chunk in json_chunks(rows):
            self.execute(sql, (chunk, *params))


class Database:
    def __init__(self, backend: Bridge | Local):
        self.backend = backend
        self.closed = False

    def execute(self, sql: str, params: Sequence[Any] = ()) -> Result:
        rows, changes = self.backend.all(Statement(sql, tuple(params)))
        return Result(rows, changes)

    @contextmanager
    def batch(self):
        batch = Batch()
        yield batch
        if not batch.statements:
            return
        try:
            results = self.backend.batch(batch.statements)
        except SqlError:
            for explain in batch.explain:
                explain()
            raise
        batch.results = [Result(rows, changes) for rows, changes in results]

    def insert_json(
        self, sql: str, rows: Sequence[dict[str, Any]], params: Sequence[Any] = ()
    ):
        """Insert many rows with one bound JSON array per statement.

        `sql` reads the array as `json_each(?)` through its first parameter, followed by `params`.
        """
        for chunk in json_chunks(rows):
            self.execute(sql, (chunk, *params))

    def close(self):
        if isinstance(self.backend, Local):
            self.backend.close()
        self.closed = True

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()
        return False


def connect(url: str | None = None) -> Database:
    """Open the catalog at `url`, `SKYWANDER_DATA_URL` by default; `sqlite:` URLs open a local file."""
    url = url or os.environ["SKYWANDER_DATA_URL"]
    if url.startswith("sqlite:"):
        return Database(
            Local(url.removeprefix("sqlite:").removeprefix("//") or ":memory:")
        )
    return Database(Bridge(url))


@contextmanager
def lease(connection: Database, key: str, *, wait: bool = True):
    """Hold the `atlas_locks` lease `key`, renewing it until the block exits.

    Replaces Postgres session advisory locks. Yields whether the lease was taken; with `wait=False` the block runs
    with `False` instead of waiting when another holder has it.
    """
    token = str(uuid4())
    claim = f"""INSERT INTO atlas_locks (key,token,expires_at) VALUES (?,?,{at(f"+{LEASE_SECONDS} seconds")})
        ON CONFLICT (key) DO UPDATE SET token=excluded.token,expires_at=excluded.expires_at
        WHERE atlas_locks.expires_at<{NOW} RETURNING token"""
    while True:
        row = connection.execute(claim, (key, token)).fetchone()
        if row and row["token"] == token:
            break
        if not wait:
            yield False
            return
        time.sleep(1)
    stop = threading.Event()
    lost = threading.Event()

    def renew():
        while not stop.wait(RENEW_SECONDS):
            try:
                updated = connection.execute(
                    f"""UPDATE atlas_locks SET expires_at={at(f"+{LEASE_SECONDS} seconds")}
                    WHERE key=? AND token=?""",
                    (key, token),
                ).rowcount
            except DataError:
                # A missed renewal is retried; the lease outlives two intervals.
                continue
            if not updated:
                lost.set()
                return

    thread = threading.Thread(target=renew, name=f"lease:{key}", daemon=True)
    thread.start()
    try:
        yield True
    finally:
        stop.set()
        thread.join()
        try:
            connection.execute(
                "DELETE FROM atlas_locks WHERE key=? AND token=?", (key, token)
            )
        except DataError:
            pass  # The lease expires on its own.
    if lost.is_set():
        raise RuntimeError(f"The {key} lease was lost while it was held")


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
   VALUES (?,?,?,?,?,?,?,?,?,?)"""
CANDIDATE_INSERT = f"""INSERT INTO atlas_candidates (id, run_id, {", ".join(CANDIDATE_COLUMNS)}, evidence)
   SELECT value->>'id', ?, {", ".join(f"value->>'{name}'" for name in CANDIDATE_COLUMNS)}, value->'evidence'
   FROM json_each(?)"""


def run_statement(
    run: dict[str, Any], generation_id: str, status: str, summary: Any, product_id=None
):
    return (
        RUN_INSERT,
        (
            run["id"],
            run["request_id"],
            generation_id,
            run["algorithm_version"],
            run["ranker"],
            run["frame_hash"],
            run["frame_count"],
            status,
            finite_json(summary),
            product_id,
        ),
    )


def queue_candidate_run(
    batch: Batch,
    run: dict[str, Any],
    candidates: list[dict[str, Any]],
    generation_id: str,
    *,
    product_id: str | None = None,
) -> int:
    """Queue a detection run and its candidates in the caller's batch; returns the stored candidate count."""
    batch.execute(
        *run_statement(run, generation_id, run["status"], run["summary"], product_id)
    )
    unique: dict[str, dict[str, Any]] = {}
    for item in candidates:
        unique.setdefault(item["candidate_key"], item)
    rows = [
        {
            "id": str(uuid4()),
            **{name: bind(item[name]) for name in CANDIDATE_COLUMNS},
            "evidence": item["evidence"],
        }
        for item in unique.values()
    ]
    chunk: list[dict[str, Any]] = []
    size = 0
    for row in rows:
        length = len(json.dumps(finite_json(row), allow_nan=False))
        if chunk and size + length > JSON_CHUNK_BYTES:
            batch.execute(CANDIDATE_INSERT, (run["id"], finite_json(chunk)))
            chunk, size = [], 0
        chunk.append(row)
        size += length
    if chunk:
        batch.execute(CANDIDATE_INSERT, (run["id"], finite_json(chunk)))
    return len(rows)


def failed_run(run: dict[str, Any], generation_id: str, error: Exception):
    """The run recorded when its candidates cannot be stored; the imagery still publishes."""
    summary = {
        **run["summary"],
        "reason": "error",
        "message": f"Candidates could not be stored ({type(error).__name__}). The imagery is unaffected.",
    }
    return run_statement(run, generation_id, "failed", summary)
