"""The D1 catalog client: parameters, batches, guards, leases, and the data bridge protocol."""

import json
import sys
import threading
import unittest
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from uuid import UUID

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src/backend"))

import database
from database import NOW, Database, DataError, SqlError, connect, lease, merge
from fixtures import catalog, region_request


class BridgeServer:
    """The Worker's data bridge, served from a local catalog."""

    def __init__(self, connection: Database):
        backend = connection.backend
        assert isinstance(backend, database.Local)
        self.statements = []

        outer = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format, *args):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                try:
                    if self.path == "/data/query":
                        outer.statements.append(body["sql"])
                        rows, changes = backend.all(
                            database.Statement(body["sql"], body["params"])
                        )
                        payload = {"rows": rows, "changes": changes}
                    else:
                        statements = [
                            database.Statement(item["sql"], item["params"])
                            for item in body["statements"]
                        ]
                        outer.statements.extend(item.sql for item in statements)
                        payload = {
                            "results": [
                                {"rows": r, "changes": c}
                                for r, c in backend.batch(statements)
                            ]
                        }
                    status = 200
                except SqlError as error:
                    payload, status = {"error": str(error)}, 500
                data = json.dumps(payload).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}/data"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *_):
        self.server.shutdown()
        self.server.server_close()


class ParameterTests(unittest.TestCase):
    def test_values_bind_and_decode_like_the_catalog(self):
        connection = catalog(self)
        moment = datetime(2026, 7, 20, 3, 4, 5, 678000, tzinfo=UTC)
        row = connection.execute(
            "SELECT ? AS moment,? AS document,? AS flag,? AS id,? AS empty",
            (moment, {"a": [1, 2]}, True, UUID(int=1), None),
        ).fetchone()
        self.assertEqual(row["moment"], moment)
        self.assertEqual(row["document"], {"a": [1, 2]})
        self.assertEqual(row["flag"], 1)
        self.assertEqual(row["id"], "00000000-0000-0000-0000-000000000001")
        self.assertIsNone(row["empty"])
        with self.assertRaises(ValueError):
            connection.execute("SELECT ?", (float("nan"),))
        with self.assertRaises(TypeError):
            connection.execute("SELECT ?", (object(),))

    def test_timestamps_are_iso_text_with_milliseconds(self):
        connection = catalog(self)
        stamp = connection.execute(f"SELECT {NOW} AS now").fetchone()["now"]
        self.assertIsInstance(stamp, datetime)
        self.assertEqual(stamp.tzinfo, UTC)
        self.assertEqual(
            database.timestamp(datetime(2026, 1, 2, 3, 4, 5, tzinfo=UTC)),
            "2026-01-02T03:04:05.000Z",
        )
        with self.assertRaises(ValueError):
            database.at("1 day; DROP TABLE atlas_locks")

    def test_merge_replaces_top_level_keys_like_jsonb_concatenation(self):
        connection = catalog(self)
        expression, params = merge(
            "counts", {"a": 2, "nested": {"x": 1}, "list": [1], "gone": None}
        )
        row = connection.execute(
            f"SELECT {expression.replace('counts', '?', 1)} AS merged",
            ({"a": 1, "b": 1, "nested": {"y": 1}, "gone": 3}, *params),
        ).fetchone()
        self.assertEqual(
            row["merged"],
            {"a": 2, "b": 1, "nested": {"x": 1}, "list": [1], "gone": None},
        )


class BatchTests(unittest.TestCase):
    def test_batch_applies_atomically(self):
        connection = catalog(self)
        with connection.batch() as batch:
            batch.execute(
                "INSERT INTO atlas_locks (key,token,expires_at) VALUES ('a','1','x')"
            )
            index = batch.execute("SELECT count(*) AS n FROM atlas_locks")
        self.assertEqual(batch.results[index].fetchone()["n"], 1)
        with self.assertRaises(SqlError), connection.batch() as batch:
            batch.execute(
                "INSERT INTO atlas_locks (key,token,expires_at) VALUES ('b','1','x')"
            )
            batch.execute(
                "INSERT INTO atlas_locks (key,token,expires_at) VALUES ('a','2','x')"
            )
        self.assertEqual(
            connection.execute("SELECT count(*) AS n FROM atlas_locks").fetchone()["n"],
            1,
        )

    def test_failed_guard_rolls_back_and_explains(self):
        connection = catalog(self)
        explained = []
        with self.assertRaises(SqlError), connection.batch() as batch:
            batch.execute(
                "INSERT INTO atlas_locks (key,token,expires_at) VALUES ('a','1','x')"
            )
            batch.guard("EXISTS (SELECT 1 FROM atlas_locks WHERE key=?)", ("missing",))
            batch.explain.append(lambda: explained.append(True))
        self.assertEqual(explained, [True])
        self.assertEqual(
            connection.execute("SELECT count(*) AS n FROM atlas_locks").fetchone()["n"],
            0,
        )
        with connection.batch() as batch:
            batch.guard("1")
            batch.execute(
                "INSERT INTO atlas_locks (key,token,expires_at) VALUES ('a','1','x')"
            )
        self.assertEqual(
            connection.execute("SELECT count(*) AS n FROM atlas_locks").fetchone()["n"],
            1,
        )

    def test_json_rows_insert_in_bounded_chunks(self):
        connection = catalog(self)
        rows = [
            {
                "key": f"k{index}",
                "token": "t",
                "expires_at": datetime(2026, 1, 1, tzinfo=UTC),
            }
            for index in range(25)
        ]
        sql = """INSERT INTO atlas_locks (key,token,expires_at)
            SELECT value->>'key',value->>'token',value->>'expires_at' FROM json_each(?)"""
        with (
            patch("database.JSON_CHUNK_BYTES", 200),
            patch.object(connection, "execute", wraps=connection.execute) as execute,
        ):
            connection.insert_json(sql, rows)
        self.assertGreater(execute.call_count, 1)
        stored = connection.execute(
            "SELECT count(*) AS n, min(expires_at) AS first FROM atlas_locks"
        ).fetchone()
        self.assertEqual(stored["n"], 25)
        self.assertEqual(stored["first"], datetime(2026, 1, 1, tzinfo=UTC))

    def test_rowcount_counts_only_changed_rows(self):
        connection = catalog(self)
        request = region_request(connection)
        self.assertEqual(
            connection.execute(
                "UPDATE atlas_region_requests SET error='x' WHERE id=?", (request,)
            ).rowcount,
            1,
        )
        self.assertEqual(
            connection.execute("SELECT * FROM atlas_region_requests").rowcount, 0
        )

    def test_foreign_keys_are_enforced_like_d1(self):
        connection = catalog(self)
        with self.assertRaises(SqlError):
            connection.execute(
                "INSERT INTO atlas_region_requests (id,region_id,request_hash,parameters) VALUES ('r','missing','h','{}')"
            )


class LeaseTests(unittest.TestCase):
    def test_lease_excludes_other_holders_until_released(self):
        connection = catalog(self)
        with lease(connection, "atlas/v1") as held:
            self.assertTrue(held)
            with lease(connection, "atlas/v1", wait=False) as other:
                self.assertFalse(other)
            with lease(connection, "atlas/v2", wait=False) as other:
                self.assertTrue(other)
        with lease(connection, "atlas/v1", wait=False) as held:
            self.assertTrue(held)
        self.assertEqual(
            connection.execute("SELECT count(*) AS n FROM atlas_locks").fetchone()["n"],
            0,
        )

    def test_expired_lease_can_be_taken_over(self):
        connection = catalog(self)
        connection.execute(
            f"INSERT INTO atlas_locks (key,token,expires_at) VALUES ('atlas/v1','stale',{database.at('-1 seconds')})"
        )
        with lease(connection, "atlas/v1", wait=False) as held:
            self.assertTrue(held)

    def test_lost_lease_fails_the_holder(self):
        connection = catalog(self)
        with (
            patch("database.RENEW_SECONDS", 0.01),
            self.assertRaises(RuntimeError),
            lease(connection, "atlas/v1"),
        ):
            connection.execute("DELETE FROM atlas_locks")
            threading.Event().wait(0.1)


class BridgeTests(unittest.TestCase):
    def test_bridge_runs_queries_and_batches(self):
        local = catalog(self)
        with BridgeServer(local) as server, connect(server.url) as remote:
            request = region_request(remote)
            self.assertEqual(
                remote.execute(
                    "SELECT id FROM atlas_region_requests WHERE id=?", (request,)
                ).fetchone()["id"],
                request,
            )
            with remote.batch() as batch:
                batch.execute(
                    "UPDATE atlas_region_requests SET error=? WHERE id=?",
                    ("x", request),
                )
            self.assertEqual(batch.results[0].rowcount, 1)
            with self.assertRaises(SqlError), remote.batch() as batch:
                batch.execute("UPDATE atlas_region_requests SET error='y'")
                batch.guard("0")
            self.assertEqual(
                local.execute("SELECT error FROM atlas_region_requests").fetchone()[
                    "error"
                ],
                "x",
            )
            with self.assertRaises(SqlError):
                remote.execute("SELECT * FROM missing_table")

    def test_unreachable_bridge_is_a_data_error(self):
        with (
            connect("http://127.0.0.1:9/data") as remote,
            self.assertRaises(DataError) as caught,
        ):
            remote.execute("SELECT 1")
        self.assertNotIsInstance(caught.exception, SqlError)


if __name__ == "__main__":
    unittest.main()
