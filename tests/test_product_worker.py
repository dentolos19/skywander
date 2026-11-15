"""Scientific product publication and shared queue checks."""

import os
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from unittest.mock import MagicMock, patch
from urllib.parse import urlparse
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src-worker"))

from config import DETECTION_VERSION
from database import connect
from product_worker import VERSION, execute_product, output_files
from psycopg import sql
from region_budget import Budget, LeaseLost
from worker import claim, finish, queue_health


class ProductFilesTest(unittest.TestCase):
    def test_candidate_version_is_independent_of_image_products(self):
        self.assertNotEqual(DETECTION_VERSION, VERSION)
        for candidate_version, accepted in (
            (DETECTION_VERSION, True),
            (VERSION, False),
        ):
            with self.subTest(version=candidate_version):
                connection, ledger, quota = MagicMock(), MagicMock(), MagicMock()
                connection.__enter__.return_value = connection
                ledger.__enter__.return_value = ledger
                connection.execute.return_value.fetchone.return_value = {
                    "kind": "candidates",
                    "version": candidate_version,
                    "parameters": {"kind": "candidates"},
                    "inventory": {},
                }
                with (
                    patch.dict(
                        os.environ, {"DATABASE_URL": "postgresql://localhost/test"}
                    ),
                    patch("product_worker.connect", side_effect=[connection, ledger]),
                    patch("product_worker.Budget", return_value=quota),
                    patch("product_worker.keep_alive"),
                    patch("product_worker.storage_client"),
                    patch("candidate_worker.run_candidates") as run,
                    patch("product_worker.LOG.exception"),
                ):
                    self.assertEqual(
                        execute_product(str(uuid4()), str(uuid4())),
                        0 if accepted else 1,
                    )
                self.assertEqual(run.called, accepted)

    def test_assets_cannot_escape_the_product_directory(self):
        with tempfile.TemporaryDirectory(dir=Path.cwd() / ".tmp") as temporary:
            directory = Path(temporary)
            (directory / "image.png").write_bytes(b"image")
            self.assertEqual(
                list(
                    output_files(
                        {"kind": "cube", "assets": {"image.png": "image.png"}},
                        "cube",
                        directory,
                    )
                ),
                ["image.png"],
            )
            for assets in (
                {"../image.png": "image.png"},
                {"image.png": "../image.png"},
                {"image.fits": "image.png"},
            ):
                with self.assertRaises(ValueError):
                    output_files({"kind": "cube", "assets": assets}, "cube", directory)

    def test_revoked_lease_cannot_publish_uploaded_product(self):
        request_id, token = str(uuid4()), str(uuid4())
        connection, ledger, quota = MagicMock(), MagicMock(), MagicMock()
        connection.__enter__.return_value = connection
        ledger.__enter__.return_value = ledger
        connection.execute.return_value.fetchone.return_value = {
            "kind": "cube",
            "version": VERSION,
            "parameters": {"kind": "cube", "ra": 0, "dec": 0, "size_deg": 0.3},
            "inventory": None,
        }
        quota.fence.side_effect = LeaseLost("revoked")

        def cube(_params, _quota, directory):
            (directory / "cube.fits").write_bytes(b"data")
            return {"kind": "cube", "assets": {"cube.fits": "cube.fits"}}

        with (
            patch.dict(os.environ, {"DATABASE_URL": "postgresql://localhost/test"}),
            patch("product_worker.connect", side_effect=[connection, ledger]),
            patch("product_worker.Budget", return_value=quota),
            patch("product_worker.keep_alive"),
            patch("product_worker.storage_client"),
            patch("product_worker.upload_file") as upload,
            patch("spectral_products.run_cube", side_effect=cube),
            patch("product_worker.LOG.warning"),
        ):
            self.assertEqual(execute_product(request_id, token), 1)
        upload.assert_called_once()
        self.assertFalse(
            any(
                "SET state='ready'" in call.args[0]
                for call in connection.execute.call_args_list
            )
        )

    def test_empty_result_preserves_sampled_reason_and_diagnostics(self):
        request_id, token = str(uuid4()), str(uuid4())
        connection, ledger, quota = MagicMock(), MagicMock(), MagicMock()
        connection.__enter__.return_value = connection
        ledger.__enter__.return_value = ledger
        connection.execute.return_value.fetchone.return_value = {
            "kind": "difference",
            "version": VERSION,
            "parameters": {"kind": "difference"},
            "inventory": None,
        }
        manifest = {
            "kind": "difference",
            "available": False,
            "reason": "No validated exposure pair was found in the sampled observations.",
            "epochs": {"a": {"examined": 2}, "b": {"examined": 3}},
            "assets": {},
        }
        with (
            patch.dict(os.environ, {"DATABASE_URL": "postgresql://localhost/test"}),
            patch("product_worker.connect", side_effect=[connection, ledger]),
            patch("product_worker.Budget", return_value=quota),
            patch("product_worker.keep_alive"),
            patch("product_worker.storage_client"),
            patch("calibrated_difference.run_difference", return_value=manifest),
        ):
            self.assertEqual(execute_product(request_id, token), 0)
        update = next(
            call
            for call in connection.execute.call_args_list
            if "SET state='empty'" in call.args[0]
        )
        self.assertEqual(update.args[1][0].obj, manifest)
        self.assertEqual(update.args[1][1], manifest["reason"])
        quota.fence.assert_called_once()


@unittest.skipUnless(os.getenv("ATLAS_INTEGRATION") == "1", "Requires local Postgres")
class ProductQueueTest(unittest.TestCase):
    def test_both_queues_share_order_and_cancellation_revokes_fencing(self):
        url = os.environ["DATABASE_URL"]
        self.assertIn(urlparse(url).hostname, ("localhost", "127.0.0.1"))
        region, product = uuid4(), uuid4()
        with connect(url) as connection:
            for table in ("atlas_region_requests", "atlas_product_requests"):
                connection.execute(
                    f"""CREATE TEMP TABLE {table} (
                      id uuid PRIMARY KEY,created_at timestamptz NOT NULL,state text NOT NULL,
                      counts jsonb NOT NULL DEFAULT '{{}}', inventory jsonb,
                      lease_token uuid,lease_expires_at timestamptz,attempts integer NOT NULL DEFAULT 0,
                      error text,updated_at timestamptz NOT NULL DEFAULT now()
                    )"""
                )
            connection.execute(
                "INSERT INTO atlas_region_requests(id,state,created_at) VALUES (%s,'queued',now()-interval '2 minutes')",
                (region,),
            )
            connection.execute(
                "INSERT INTO atlas_product_requests(id,state,created_at) VALUES (%s,'queued',now()-interval '1 minute')",
                (product,),
            )
            first, second = claim(connection), claim(connection)
            self.assertEqual(first[0], str(region))
            self.assertEqual(second[0], str(product))
            self.assertEqual(second[2], "product")
            self.assertFalse(queue_health(connection)[0])
            quota = Budget(connection, str(product), second[1], product=True)
            quota.stage("reading", {"channels_processed": 1}, {"source": "frozen"})
            quota.charge("input_bytes", 12)
            row = connection.execute(
                "SELECT counts,inventory FROM atlas_product_requests WHERE id=%s",
                (product,),
            ).fetchone()
            self.assertEqual(
                row["counts"], {"channels_processed": 1, "input_bytes": 12}
            )
            self.assertEqual(row["inventory"], {"source": "frozen"})
            connection.execute(
                "UPDATE atlas_product_requests SET state='canceled',lease_token=NULL,lease_expires_at=NULL WHERE id=%s",
                (product,),
            )
            with self.assertRaises(LeaseLost):
                quota.fence(connection)
            finish(
                connection,
                str(product),
                second[1],
                "failed",
                "stale worker",
                product=True,
            )
            state = connection.execute(
                "SELECT state FROM atlas_product_requests WHERE id=%s", (product,)
            ).fetchone()
            self.assertEqual(state["state"], "canceled")

    def test_five_workers_claim_distinct_mixed_jobs(self):
        url = os.environ["DATABASE_URL"]
        self.assertIn(urlparse(url).hostname, ("localhost", "127.0.0.1"))
        schema = sql.Identifier(f"product_queue_{uuid4().hex}")
        barrier = Barrier(5)
        with connect(url) as control:
            control.execute(sql.SQL("CREATE SCHEMA {}").format(schema))
            try:
                control.execute(sql.SQL("SET search_path TO {}").format(schema))
                for table in ("atlas_region_requests", "atlas_product_requests"):
                    control.execute(
                        f"""CREATE TABLE {table} (
                          id uuid PRIMARY KEY,created_at timestamptz NOT NULL,state text NOT NULL,
                          counts jsonb NOT NULL DEFAULT '{{}}',lease_token uuid,lease_expires_at timestamptz,
                          attempts integer NOT NULL DEFAULT 0,error text,updated_at timestamptz NOT NULL DEFAULT now()
                        )"""
                    )
                for index in range(6):
                    table = (
                        "atlas_region_requests"
                        if index % 2 == 0
                        else "atlas_product_requests"
                    )
                    control.execute(
                        f"INSERT INTO {table}(id,state,created_at) VALUES (%s,'queued',now()-(%s * interval '1 second'))",
                        (uuid4(), 6 - index),
                    )

                def take_job():
                    with connect(url) as connection:
                        connection.execute(
                            sql.SQL("SET search_path TO {}").format(schema)
                        )
                        barrier.wait(timeout=10)
                        return claim(connection)

                with ThreadPoolExecutor(max_workers=5) as pool:
                    claimed = list(pool.map(lambda _: take_job(), range(5)))
                self.assertTrue(all(claimed))
                self.assertEqual(len({job[0] for job in claimed}), 5)
                self.assertTrue(any(len(job) == 3 for job in claimed))
                self.assertTrue(any(len(job) == 2 for job in claimed))
                self.assertTrue(queue_health(control)[0])
            finally:
                control.execute("SET search_path TO public")
                control.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(schema))


if __name__ == "__main__":
    unittest.main()
