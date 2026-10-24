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
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from database import connect, group_lock, keep_alive
from psycopg import OperationalError, sql
from psycopg.conninfo import conninfo_to_dict
from psycopg.pq import TransactionStatus


class DatabaseTests(unittest.TestCase):
    def test_neon_direct_endpoint(self):
        for host, expected in (
            (
                "ep-atlas-pooler.us-east-1.aws.neon.tech",
                "ep-atlas.us-east-1.aws.neon.tech",
            ),
            ("ep-atlas.us-east-1.aws.neon.tech", "ep-atlas.us-east-1.aws.neon.tech"),
            ("pooler.example.com", "pooler.example.com"),
            (
                "ep-atlas-pooler.us-east-1.aws.neon.tech.example.com",
                "ep-atlas-pooler.us-east-1.aws.neon.tech.example.com",
            ),
            ("127.0.0.1", "127.0.0.1"),
        ):
            with (
                self.subTest(host=host),
                patch("psycopg.Connection.connect") as factory,
            ):
                connect(
                    f"postgresql://user:password@{host}:5432/atlas?sslmode=require&connect_timeout=10"
                )
                params = conninfo_to_dict(factory.call_args.args[0])
                self.assertEqual(params["host"], expected)
                self.assertEqual(params["dbname"], "atlas")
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
        with (
            self.assertRaises(OperationalError) as caught,
            group_lock(connection, "atlas/test"),
        ):
            connection.closed = True
            raise error
        self.assertIs(caught.exception, error)
        self.assertEqual(connection.execute.call_count, 1)


@unittest.skipUnless(os.getenv("ATLAS_INTEGRATION") == "1", "Requires local Postgres")
class DatabaseIntegration(unittest.TestCase):
    def setUp(self):
        self.url = os.environ["DATABASE_URL"]
        if urlparse(self.url).hostname not in ("127.0.0.1", "localhost"):
            self.fail("Session tests require local Postgres")

    def test_waiting_frames_resume_only_after_publication_in_their_grid(self):
        from database import defer_frame, save_row, waiting_ids
        from fixtures import configuration, observation

        region = configuration()["regions"][0]
        wavelength = region["wavelengths"][0]
        grid = wavelength["grid_id"]
        frame_id = str(uuid4())
        with connect(self.url) as connection:
            for table in ("atlas_observations", "atlas_frame_retries"):
                connection.execute(
                    f"CREATE TEMP TABLE {table} (LIKE public.{table} INCLUDING ALL)"
                )
            defer_frame(connection, grid, frame_id)
            self.assertEqual(waiting_ids(connection, grid), {frame_id})
            self.assertEqual(waiting_ids(connection, "other-grid"), set())
            save_row(
                connection,
                {**observation(), "id": str(uuid4())},
                region,
                wavelength,
                {},
                rejection="quality",
            )
            self.assertEqual(waiting_ids(connection, grid), {frame_id})
            keys = {"source": "s", "aligned": "a", "preview": "p"}
            save_row(
                connection,
                {**observation(1), "id": str(uuid4())},
                region,
                {**wavelength, "grid_id": "other-grid"},
                {},
                keys=keys,
            )
            self.assertEqual(waiting_ids(connection, grid), {frame_id})
            save_row(
                connection,
                {**observation(2), "id": str(uuid4())},
                region,
                wavelength,
                {},
                keys=keys,
            )
            self.assertEqual(waiting_ids(connection, grid), set())
            defer_frame(connection, grid, frame_id)
            self.assertEqual(waiting_ids(connection, grid), {frame_id})
            self.assertEqual(
                connection.execute(
                    "SELECT count(*) AS n FROM atlas_frame_retries"
                ).fetchone()["n"],
                1,
            )

    def test_atlas_rename_preserves_rows_and_relationships(self):
        root = Path(__file__).resolve().parents[1]
        pairs = {
            "sky": "atlas_observations",
            "sky_bookmarks": "atlas_bookmarks",
            "sky_comparisons": "atlas_comparisons",
            "sky_mosaics": "atlas_mosaics",
            "atlas_sources": "atlas_sources",
        }
        with (
            connect(self.url) as connection,
            connection.transaction(force_rollback=True),
        ):
            schema = f"rename_test_{uuid4().hex}"
            connection.execute(
                sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema))
            )
            connection.execute(
                sql.SQL("SET LOCAL search_path TO {}").format(sql.Identifier(schema))
            )
            for name in ("20261008141729_strange_lake", "20261009055706_illegal_bucky"):
                connection.execute(
                    (root / "migrations" / name / "migration.sql").read_text()
                )
            connection.execute("""
                INSERT INTO sky (id,region_id,grid_id,freq,observed_at,observation_id,source_id,detector,
                    collection,processing_version,processing_order,status,source_url,metadata,rejection_reason)
                VALUES ('00000000-0000-4000-8000-000000000001','region','grid','0.910um',now(),'obs','source',
                    'D1','qr3','v1',1,'rejected','https://example.com/source.fits','{}','quality');
                INSERT INTO atlas_sources (id,atlas_version,source_id,processing_version,observed_at,metadata)
                VALUES ('00000000-0000-4000-8000-000000000001','version','source','v1',now(),'{"source":true}');
                INSERT INTO sky_bookmarks VALUES ('region','Region','{"ra":270,"dec":66.5607,"fov":0.6}',0);
                INSERT INTO sky_mosaics (id,atlas_version,freq,week_start,week_end,object_key,metadata) VALUES
                    ('00000000-0000-4000-8000-000000000001','version','0.910um','2026-07-20','2026-07-27',
                     'atlas/version/weeks/a/mosaic.fits','{}'),
                    ('00000000-0000-4000-8000-000000000002','version','0.910um','2026-07-27','2026-08-03',
                     'atlas/version/weeks/b/mosaic.fits','{}');
                INSERT INTO sky_comparisons (id,atlas_version,freq,mosaic_a,mosaic_b,object_prefix,metadata)
                VALUES ('00000000-0000-4000-8000-000000000001','version','0.910um',
                    '00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002',
                    'atlas/version/comparisons/pair','{"evidence":true}');
            """)
            before = {}
            for old in pairs:
                before[old] = (
                    connection.execute(
                        "SELECT %s::regclass::oid AS oid", (old,)
                    ).fetchone()["oid"],
                    connection.execute(
                        sql.SQL(
                            "SELECT to_jsonb(t) AS row FROM {} t ORDER BY id"
                        ).format(sql.Identifier(old))
                    ).fetchall(),
                )
            constraints = connection.execute(
                "SELECT oid FROM pg_constraint WHERE connamespace=%s::regnamespace ORDER BY oid",
                (schema,),
            ).fetchall()
            indexes = connection.execute(
                "SELECT indexrelid FROM pg_index WHERE indrelid IN (SELECT oid FROM pg_class WHERE relnamespace=%s::regnamespace) ORDER BY indexrelid",
                (schema,),
            ).fetchall()
            connection.execute(
                (
                    root
                    / "migrations/20261017083935_renamed_atlas_tables/migration.sql"
                ).read_text()
            )
            for old, new in pairs.items():
                oid, rows = before[old]
                self.assertEqual(
                    connection.execute(
                        "SELECT %s::regclass::oid AS oid", (new,)
                    ).fetchone()["oid"],
                    oid,
                )
                self.assertEqual(
                    connection.execute(
                        sql.SQL(
                            "SELECT to_jsonb(t) AS row FROM {} t ORDER BY id"
                        ).format(sql.Identifier(new))
                    ).fetchall(),
                    rows,
                )
                if old != new:
                    self.assertIsNone(
                        connection.execute(
                            "SELECT to_regclass(%s) AS old", (old,)
                        ).fetchone()["old"]
                    )
            self.assertEqual(
                connection.execute(
                    "SELECT oid FROM pg_constraint WHERE connamespace=%s::regnamespace ORDER BY oid",
                    (schema,),
                ).fetchall(),
                constraints,
            )
            self.assertEqual(
                connection.execute(
                    "SELECT indexrelid FROM pg_index WHERE indrelid IN (SELECT oid FROM pg_class WHERE relnamespace=%s::regnamespace) ORDER BY indexrelid",
                    (schema,),
                ).fetchall(),
                indexes,
            )
            self.assertEqual(
                connection.execute(
                    "SELECT count(*) AS n FROM atlas_comparisons c JOIN atlas_mosaics a ON a.id=c.mosaic_a JOIN atlas_mosaics b ON b.id=c.mosaic_b"
                ).fetchone()["n"],
                1,
            )

    def test_idle_session_and_lock_lifetime(self):
        with connect(self.url) as idle:
            idle.execute("SET idle_session_timeout = '500ms'")
            time.sleep(0.8)
            with self.assertRaises(OperationalError):
                idle.execute("SELECT 1")
        grid = "atlas/idle-test"
        key = int.from_bytes(
            hashlib.sha256(grid.encode()).digest()[:8], "big", signed=True
        )
        with connect(self.url) as connection, connect(self.url) as other:
            connection.execute("SET idle_session_timeout = '500ms'")
            with patch("database.KEEPALIVE_INTERVAL", 0.05), keep_alive(connection):
                with group_lock(connection, grid):
                    time.sleep(0.8)
                    self.assertEqual(
                        connection.execute("SELECT 1 AS value").fetchone()["value"], 1
                    )
                    self.assertFalse(
                        other.execute(
                            "SELECT pg_try_advisory_lock(%s) AS locked", (key,)
                        ).fetchone()["locked"]
                    )
                self.assertTrue(
                    other.execute(
                        "SELECT pg_try_advisory_lock(%s) AS locked", (key,)
                    ).fetchone()["locked"]
                )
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
            other.execute(
                "SELECT pg_terminate_backend(%s)", (connection.info.backend_pid,)
            )
            deadline = time.monotonic() + 1
            while not connection.closed and time.monotonic() < deadline:
                time.sleep(0.01)
            self.assertTrue(connection.closed)
            connection.execute("SELECT 1")


if __name__ == "__main__":
    unittest.main()
