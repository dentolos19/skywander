"""Postgres catalog publication and per-group processing locks."""

import hashlib
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from threading import Event

from psycopg import OperationalError
from psycopg.conninfo import conninfo_to_dict, make_conninfo
from psycopg.errors import InFailedSqlTransaction
from psycopg.pq import TransactionStatus
from psycopg.rows import dict_row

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
