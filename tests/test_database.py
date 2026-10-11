"""Pipeline session lifetime and publication lock checks."""

import hashlib
import os
import sys
import time
import unittest
from pathlib import Path
from threading import Event
from unittest.mock import MagicMock, patch
from urllib.parse import urlparse

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from database import connect, group_lock, keep_alive
from psycopg import OperationalError
from psycopg.conninfo import conninfo_to_dict
from psycopg.pq import TransactionStatus


class DatabaseTests(unittest.TestCase):
    def test_neon_direct_endpoint(self):
        for host, expected in (
            ("ep-sky-pooler.us-east-1.aws.neon.tech", "ep-sky.us-east-1.aws.neon.tech"),
            ("ep-sky.us-east-1.aws.neon.tech", "ep-sky.us-east-1.aws.neon.tech"),
            ("pooler.example.com", "pooler.example.com"),
            ("ep-sky-pooler.us-east-1.aws.neon.tech.example.com", "ep-sky-pooler.us-east-1.aws.neon.tech.example.com"),
            ("127.0.0.1", "127.0.0.1"),
        ):
            with self.subTest(host=host), patch("psycopg.Connection.connect") as factory:
                connect(f"postgresql://user:password@{host}:5432/sky?sslmode=require&connect_timeout=10")
                params = conninfo_to_dict(factory.call_args.args[0])
                self.assertEqual(params["host"], expected)
                self.assertEqual(params["dbname"], "sky")
                self.assertEqual(params["password"], "password")
                self.assertEqual(params["sslmode"], "require")
                self.assertEqual(params["connect_timeout"], "10")
                self.assertTrue(factory.call_args.kwargs["autocommit"])

    def test_heartbeat_stops_after_work(self):
        connection = MagicMock()
        connection.info.transaction_status = TransactionStatus.INTRANS
        called = Event()
        connection.execute.side_effect = lambda _: called.set() or MagicMock()
        with patch("database.KEEPALIVE_INTERVAL", 0.01), keep_alive(connection):
            self.assertFalse(called.wait(0.05))
            connection.info.transaction_status = TransactionStatus.IDLE
            self.assertTrue(called.wait(1))
        count = connection.execute.call_count
        time.sleep(0.05)
        self.assertEqual(connection.execute.call_count, count)
        connection.close.assert_not_called()

    def test_lost_heartbeat_fails_without_reconnecting(self):
        connection = MagicMock()
        connection.info.transaction_status = TransactionStatus.IDLE
        error = OperationalError("Session lost")
        connection.execute.side_effect = error
        closed = Event()
        connection.close.side_effect = closed.set
        with (
            self.assertRaises(OperationalError) as caught,
            patch("database.KEEPALIVE_INTERVAL", 0.01),
            keep_alive(connection),
        ):
            self.assertTrue(closed.wait(1))
        self.assertIs(caught.exception, error)
        connection.close.assert_called_once()
        connection.execute.assert_called_once_with("SELECT 1")

    def test_closed_session_preserves_original_error(self):
        connection = MagicMock(closed=False)
        error = OperationalError("SSL connection has been closed unexpectedly")
        with self.assertRaises(OperationalError) as caught, group_lock(connection, "atlas/test"):
            connection.closed = True
            raise error
        self.assertIs(caught.exception, error)
        self.assertEqual(connection.execute.call_count, 1)


@unittest.skipUnless(os.getenv("SKY_INTEGRATION") == "1", "Requires local Postgres")
class DatabaseIntegration(unittest.TestCase):
    def setUp(self):
        self.url = os.environ["DATABASE_URL"]
        if urlparse(self.url).hostname not in ("127.0.0.1", "localhost"):
            self.fail("Session tests require local Postgres")

    def test_idle_session_and_lock_lifetime(self):
        with connect(self.url) as idle:
            idle.execute("SET idle_session_timeout = '500ms'")
            time.sleep(0.8)
            with self.assertRaises(OperationalError):
                idle.execute("SELECT 1")
        grid = "atlas/idle-test"
        key = int.from_bytes(hashlib.sha256(grid.encode()).digest()[:8], "big", signed=True)
        with connect(self.url) as connection, connect(self.url) as other:
            connection.execute("SET idle_session_timeout = '500ms'")
            with patch("database.KEEPALIVE_INTERVAL", 0.05), keep_alive(connection):
                with group_lock(connection, grid):
                    time.sleep(0.8)
                    self.assertEqual(connection.execute("SELECT 1 AS value").fetchone()["value"], 1)
                    self.assertFalse(
                        other.execute("SELECT pg_try_advisory_lock(%s) AS locked", (key,)).fetchone()["locked"]
                    )
                self.assertTrue(other.execute("SELECT pg_try_advisory_lock(%s) AS locked", (key,)).fetchone()["locked"])
                other.execute("SELECT pg_advisory_unlock(%s)", (key,))

    def test_terminated_session_fails(self):
        with (
            connect(self.url) as connection,
            connect(self.url) as other,
            patch("database.KEEPALIVE_INTERVAL", 0.01),
            self.assertRaises(OperationalError),
            keep_alive(connection),
            group_lock(connection, "atlas/terminated-test"),
        ):
            other.execute("SELECT pg_terminate_backend(%s)", (connection.info.backend_pid,))
            deadline = time.monotonic() + 1
            while not connection.closed and time.monotonic() < deadline:
                time.sleep(0.01)
            self.assertTrue(connection.closed)
            connection.execute("SELECT 1")


if __name__ == "__main__":
    unittest.main()
