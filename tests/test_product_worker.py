"""Scientific product publication and shared queue checks."""

import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from unittest.mock import MagicMock, patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src/backend"))

from config import DETECTION_VERSION
from database import at
from fixtures import catalog, region_request
from product_worker import VERSION, execute_product, output_files
from region_budget import Budget, LeaseLost
from worker import claim, finish, queue_health


def statements(connection):
    """Every statement run directly or queued in a batch on a mocked connection."""
    batch = connection.batch.return_value.__enter__.return_value
    return [*connection.execute.call_args_list, *batch.execute.call_args_list]


def product_request(connection, *, created="-1 minutes"):
    from uuid import uuid4 as new_id

    request = str(new_id())
    connection.execute(
        f"""INSERT INTO atlas_product_requests (id,request_hash,kind,version,parameters,created_at)
        VALUES (?,?,'cube',?,'{{}}',{at(created)})""",
        (request, request, VERSION),
    )
    return request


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
                    patch("product_worker.connect", side_effect=[connection, ledger]),
                    patch("product_worker.Budget", return_value=quota),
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
            patch("product_worker.connect", side_effect=[connection, ledger]),
            patch("product_worker.Budget", return_value=quota),
            patch("product_worker.storage_client"),
            patch("product_worker.upload_file") as upload,
            patch("spectral_products.run_cube", side_effect=cube),
            patch("product_worker.LOG.warning"),
        ):
            self.assertEqual(execute_product(request_id, token), 1)
        upload.assert_called_once()
        self.assertFalse(
            any("SET state='ready'" in call.args[0] for call in statements(connection))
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
            patch("product_worker.connect", side_effect=[connection, ledger]),
            patch("product_worker.Budget", return_value=quota),
            patch("product_worker.storage_client"),
            patch("calibrated_difference.run_difference", return_value=manifest),
        ):
            self.assertEqual(execute_product(request_id, token), 0)
        update = next(
            call
            for call in statements(connection)
            if "SET state='empty'" in call.args[0]
        )
        self.assertEqual(update.args[1][0], manifest)
        self.assertEqual(update.args[1][1], manifest["reason"])
        quota.fence.assert_called_once()


class ProductQueueTest(unittest.TestCase):
    def test_both_queues_share_order_and_cancellation_revokes_fencing(self):
        connection = catalog(self)
        region = region_request(connection, created_at="2000-01-01T00:00:00.000Z")
        product = product_request(connection)
        first, second = claim(connection), claim(connection)
        self.assertEqual(first[0], region)
        self.assertEqual(second[0], product)
        self.assertEqual(second[2], "product")
        self.assertFalse(queue_health(connection)[0])
        quota = Budget(connection, product, second[1], product=True)
        quota.stage("reading", {"channels_processed": 1}, {"source": "frozen"})
        quota.charge("input_bytes", 12)
        row = connection.execute(
            "SELECT counts,inventory FROM atlas_product_requests WHERE id=?", (product,)
        ).fetchone()
        self.assertEqual(row["counts"], {"channels_processed": 1, "input_bytes": 12})
        self.assertEqual(row["inventory"], {"source": "frozen"})
        connection.execute(
            "UPDATE atlas_product_requests SET state='canceled',lease_token=NULL,lease_expires_at=NULL WHERE id=?",
            (product,),
        )
        with self.assertRaises(LeaseLost), connection.batch() as batch:
            quota.fence(batch)
            batch.execute(
                "UPDATE atlas_product_requests SET state='ready' WHERE id=?", (product,)
            )
        finish(connection, product, second[1], "failed", "stale worker", product=True)
        state = connection.execute(
            "SELECT state FROM atlas_product_requests WHERE id=?", (product,)
        ).fetchone()
        self.assertEqual(state["state"], "canceled")

    def test_five_workers_claim_distinct_mixed_jobs(self):
        control = catalog(self)
        for index in range(6):
            if index % 2 == 0:
                region_request(control, created_at=f"2000-01-01T00:00:0{index}.000Z")
            else:
                product_request(control, created=f"-{60 - index} seconds")
        barrier = Barrier(5)

        def take_job():
            barrier.wait(timeout=10)
            return claim(control)

        with ThreadPoolExecutor(max_workers=5) as pool:
            claimed = list(pool.map(lambda _: take_job(), range(5)))
        self.assertTrue(all(claimed))
        self.assertEqual(len({job[0] for job in claimed}), 5)
        self.assertTrue(any(len(job) == 3 for job in claimed))
        self.assertTrue(any(len(job) == 2 for job in claimed))
        self.assertTrue(queue_health(control)[0])


if __name__ == "__main__":
    unittest.main()
