"""Focused on-demand region identity and publication checks."""

import os
import signal
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from types import SimpleNamespace
from unittest.mock import MagicMock, call, patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src/backend"))

from cache import cutout_key
from config import PIPELINE_VERSION
from database import DataError, at
from fixtures import catalog, observation, region_request
from region_budget import (
    INPUT_LIMIT,
    OUTPUT_LIMIT,
    SOURCE_LIMIT,
    Budget,
    LeaseLost,
    WorkLimit,
)
from worker import (
    VERSION_ERROR,
    ProcessingVersionMismatch,
    claim,
    configure_ca,
    execute,
    exit_on_sigterm,
    finish,
    prepare_inventory,
    publish_generation,
    queue_health,
    region_config,
    run_one,
)


class WorkerTest(unittest.TestCase):
    def test_serve_process_exits_on_container_stop_signal(self):
        previous = signal.getsignal(signal.SIGTERM)
        try:
            exit_on_sigterm()
            with self.assertRaises(SystemExit) as stopped:
                signal.raise_signal(signal.SIGTERM)
            self.assertEqual(stopped.exception.code, 143)
        finally:
            signal.signal(signal.SIGTERM, previous)

    def test_worker_terminates_child_after_lease_revocation(self):
        connection = MagicMock()
        connection.execute.return_value.fetchone.return_value = None
        child = MagicMock()
        child.__enter__.return_value = child
        child.wait.side_effect = [subprocess.TimeoutExpired("worker", 15), 0]
        child.poll.return_value = None
        with (
            patch("worker.subprocess.Popen", return_value=child),
            patch("worker.os.killpg", create=True) as kill_group,
        ):
            run_one(connection, (str(uuid4()), str(uuid4())))
        if os.name == "posix":
            kill_group.assert_called_once_with(child.pid, signal.SIGKILL)
            self.assertEqual(child.wait.call_args_list, [call(timeout=15), call()])
        self.assertEqual(connection.execute.call_count, 1)

    def test_worker_keeps_child_after_missed_lease_renewal(self):
        connection = MagicMock()
        connection.execute.side_effect = [
            DataError("The data bridge answered HTTP 503"),
            MagicMock(),
            MagicMock(),
        ]
        child = MagicMock()
        child.__enter__.return_value = child
        child.wait.side_effect = [
            subprocess.TimeoutExpired("worker", 15),
            subprocess.TimeoutExpired("worker", 15),
            0,
            0,
        ]
        with (
            patch("worker.subprocess.Popen", return_value=child),
            patch("worker.os.killpg", create=True),
        ):
            run_one(connection, (str(uuid4()), str(uuid4())))
        self.assertEqual(child.wait.call_args_list[:3], [call(timeout=15)] * 3)
        self.assertEqual(connection.execute.call_count, 3)

    def test_work_limit_explains_which_boundary_was_reached(self):
        self.assertIn("1,000 matching observations", str(WorkLimit("observations")))
        self.assertIn("one day", str(WorkLimit("observations")))
        self.assertIn("8 GiB", str(WorkLimit("input_bytes")))
        self.assertIn("2 GiB", str(WorkLimit("output_bytes")))
        self.assertIn("30-minute", str(WorkLimit("time")))

    def test_discovery_deduplicates_releases_and_bounds_union(self):
        source = observation()
        alternate = {**source, "source_id": "same-file-other-collection"}
        atlas = {"wavelengths": [{"id": "0.910um"}]}
        quota = SimpleNamespace(stage=lambda *args: None, check=lambda: None)
        with (
            patch(
                "discover.discover",
                return_value=[source, alternate],
            ) as discovery,
            patch("worker.source_head", return_value='"revision"'),
        ):
            products, _, _ = prepare_inventory(
                None, {"inventory": None, "request_hash": "x"}, atlas, quota
            )
        discovery.assert_called_once()
        self.assertEqual(discovery.call_args.args[0]["collection"], "spherex_dr1_qr3")
        self.assertEqual(len(products), 1)
        self.assertEqual(
            products[0]["collections"],
            ["spherex_qr3"],
        )
        self.assertEqual(len(products[0]["collection_metadata"]), 1)
        with (
            patch(
                "discover.discover",
                return_value=[observation(i) for i in range(114)],
            ),
            patch("worker.source_head", return_value='"revision"'),
        ):
            products, _, _ = prepare_inventory(
                None, {"inventory": None, "request_hash": "x"}, atlas, quota
            )
        self.assertEqual(len(products), 114)
        conflict = {**observation(1), "source_id": source["source_id"]}
        with (
            patch("discover.discover", return_value=[source, conflict]),
            self.assertRaisesRegex(ValueError, "Conflicting FITS sources"),
        ):
            prepare_inventory(
                None, {"inventory": None, "request_hash": "x"}, atlas, quota
            )
        with (
            patch(
                "discover.discover",
                return_value=[observation(i) for i in range(SOURCE_LIMIT + 1)],
            ),
            self.assertRaises(WorkLimit),
        ):
            prepare_inventory(
                None, {"inventory": None, "request_hash": "x"}, atlas, quota
            )

    def test_provider_ca_is_added_to_system_trust(self):
        with tempfile.TemporaryDirectory(dir=Path.cwd() / ".tmp") as directory:
            root = Path(directory)
            system = root / "system.pem"
            provider = root / "provider.pem"
            system.write_text("system-ca\n")
            provider.write_text("provider-ca\n")
            variables = {
                name: str(system)
                for name in ("SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "AWS_CA_BUNDLE")
            }
            variables["ATLAS_DEV_CA_PEM"] = ""
            with (
                patch.dict(os.environ, variables),
                patch(
                    "worker.ssl.get_default_verify_paths",
                    return_value=SimpleNamespace(
                        openssl_cafile=str(system), cafile=str(system)
                    ),
                ),
            ):
                configure_ca(provider)
                bundle = Path(os.environ["SSL_CERT_FILE"])
                self.assertEqual(os.environ["REQUESTS_CA_BUNDLE"], str(bundle))
                self.assertEqual(os.environ["AWS_CA_BUNDLE"], str(bundle))
                self.assertEqual(bundle.read_text(), "system-ca\n\nprovider-ca\n\n")
                bundle.unlink()

    def test_development_ca_is_added_without_provider_ca(self):
        with tempfile.TemporaryDirectory(dir=Path.cwd() / ".tmp") as directory:
            root = Path(directory)
            system = root / "system.pem"
            system.write_text("system-ca\n")
            variables = {
                name: str(system)
                for name in ("SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "AWS_CA_BUNDLE")
            }
            variables["ATLAS_DEV_CA_PEM"] = "local-ca\n"
            with (
                patch.dict(os.environ, variables),
                patch(
                    "worker.ssl.get_default_verify_paths",
                    return_value=SimpleNamespace(
                        openssl_cafile=str(system), cafile=str(system)
                    ),
                ),
            ):
                configure_ca(root / "missing-provider.pem")
                bundle = Path(os.environ["SSL_CERT_FILE"])
                self.assertEqual(os.environ["REQUESTS_CA_BUNDLE"], str(bundle))
                self.assertEqual(os.environ["AWS_CA_BUNDLE"], str(bundle))
                self.assertEqual(bundle.read_text(), "system-ca\n\nlocal-ca\n\n")
                bundle.unlink()

    def test_region_bounds_and_source_revision(self):
        parameters = {
            "ra": 359.9,
            "dec": 89.9,
            "size_deg": 0.3,
            "pixel_scale_arcsec": 6.2,
            "start_date": "2026-08-01",
            "end_date": "2026-08-31",
            "freq": "0.910um",
            "collection": "spherex_dr1_qr3",
            "processing_version": PIPELINE_VERSION,
        }
        region = region_config(parameters, uuid4())
        self.assertEqual((region["end"] - region["start"]).days, 31)
        with self.assertRaises(ValueError):
            region_config({**parameters, "end_date": "2026-09-01"}, uuid4())
        with self.assertRaises(ValueError):
            region_config({**parameters, "size_deg": 1.1}, uuid4())
        for version in (None, "old-version"):
            with self.assertRaises(ProcessingVersionMismatch):
                region_config({**parameters, "processing_version": version}, uuid4())
        product = {
            "source_id": "source",
            "source_url": "https://example.test",
            "processing_version": "v1",
            "etag": '"a"',
        }
        self.assertNotEqual(
            cutout_key(product, region), cutout_key({**product, "etag": '"b"'}, region)
        )

    def test_frozen_inventory_must_match_worker_processing_version(self):
        inventory = {"products": [], "fingerprint": "same", "version": "namespace"}
        for version in (None, "old-version"):
            with self.assertRaises(ProcessingVersionMismatch):
                prepare_inventory(
                    None,
                    {"inventory": {**inventory, "processing_version": version}},
                    {},
                    None,
                )
        result = prepare_inventory(
            None,
            {"inventory": {**inventory, "processing_version": PIPELINE_VERSION}},
            {},
            None,
        )
        self.assertEqual(result, ([], "same", "namespace"))

        quota = MagicMock()
        with patch("discover.discover", return_value=[]):
            prepare_inventory(
                None,
                {"inventory": None, "request_hash": "x"},
                {"wavelengths": [{}]},
                quota,
            )
        self.assertEqual(
            quota.stage.call_args.args[2]["processing_version"], PIPELINE_VERSION
        )

    def test_queued_legacy_request_fails_before_discovery(self):
        request_id, token = str(uuid4()), str(uuid4())
        connection, ledger = MagicMock(), MagicMock()
        connection.__enter__.return_value = connection
        ledger.__enter__.return_value = ledger
        connection.execute.return_value.fetchone.return_value = {"parameters": {}}
        ledger.execute.return_value.fetchone.return_value = {"id": request_id}
        with (
            patch("worker.connect", side_effect=[connection, ledger]),
            patch("worker.prepare_inventory") as prepare,
            patch("worker.finish") as finish_request,
        ):
            self.assertEqual(execute(request_id, token), 1)
        prepare.assert_not_called()
        finish_request.assert_called_once_with(
            ledger, request_id, token, "failed", VERSION_ERROR
        )

    def test_index_completeness_is_recorded_for_new_and_frozen_inventories(self):
        from discover import json_value

        for frozen in (False, True):
            for complete, partial in ((False, 1), (True, 0), (None, 0)):
                with self.subTest(frozen=frozen, complete=complete):
                    product = observation()
                    if complete is not None:
                        product["source_metadata"]["index_complete"] = complete
                    inventory = {
                        "products": json_value([product]),
                        "fingerprint": "saved",
                        "version": "namespace",
                        "processing_version": PIPELINE_VERSION,
                    }
                    connection, ledger, quota = MagicMock(), MagicMock(), MagicMock()
                    connection.__enter__.return_value = connection
                    ledger.__enter__.return_value = ledger
                    connection.execute.return_value.fetchone.return_value = {
                        "parameters": {},
                        "region_id": uuid4(),
                        "request_hash": "request",
                        "inventory": inventory if frozen else None,
                    }

                    def stop_at_reading(state, *_args):
                        if state == "reading":
                            raise LeaseLost("stop after recording inventory")

                    quota.stage.side_effect = stop_at_reading
                    with (
                        patch("worker.connect", side_effect=[connection, ledger]),
                        patch("worker.Budget", return_value=quota),
                        patch(
                            "worker.region_config", return_value={"wavelengths": [{}]}
                        ),
                        patch("worker.limit_work"),
                        patch("worker.source_head", return_value='"revision"'),
                        patch("discover.discover", return_value=[product]) as discover,
                        patch("worker.logger.warning"),
                    ):
                        self.assertEqual(execute(str(uuid4()), str(uuid4())), 1)
                    self.assertEqual(
                        quota.stage.call_args.args[:2],
                        ("reading", {"discovered": 1, "index_partial": partial}),
                    )
                    if frozen:
                        discover.assert_not_called()
                    else:
                        discover.assert_called_once()
                        self.assertEqual(
                            quota.stage.call_args.args[2]["products"][0][
                                "source_metadata"
                            ],
                            product["source_metadata"],
                        )

    def test_buffered_budget_batches_small_charges_and_flushes_on_exit(self):
        connection = MagicMock()
        connection.execute.return_value.fetchone.return_value = {"id": "req"}
        quota = Budget(connection, "req", "tok")
        with quota.buffered():
            quota.charge("input_bytes", 1024)
            quota.charge("input_bytes", 2048)
            quota.charge("output_bytes", 512)
            self.assertEqual(connection.execute.call_count, 0)
        # Flushed once for input_bytes (3072) and once for output_bytes (512).
        self.assertEqual(connection.execute.call_count, 2)
        amounts = [call.args[1][2] for call in connection.execute.call_args_list]
        self.assertEqual(amounts, [3072, 512])


def generation(connection, request_id, snapshots):
    generation_id = str(uuid4())
    connection.execute(
        "INSERT INTO atlas_region_generations (id,request_id,snapshot_ids,inventory_fingerprint) VALUES (?,?,?,?)",
        (generation_id, request_id, snapshots, "old"),
    )
    return generation_id


class WorkerIntegration(unittest.TestCase):
    def test_reclaim_clears_detection_phase_and_preserves_budget(self):
        connection = catalog(self)
        token = str(uuid4())
        inventory = {"products": ["source"], "fingerprint": "saved"}
        counts = {
            "detecting": 1,
            "input_bytes": 123,
            "output_bytes": 456,
            "processed": 7,
        }
        request_id = region_request(
            connection,
            state="publishing",
            token=token,
            lease="-1 seconds",
            attempts=1,
            counts=counts,
            inventory=inventory,
        )
        recovered = claim(connection)
        self.assertEqual(recovered[0], request_id)
        self.assertNotEqual(recovered[1], token)
        row = connection.execute(
            "SELECT state,counts,inventory,attempts FROM atlas_region_requests WHERE id=?",
            (request_id,),
        ).fetchone()
        self.assertEqual(row["state"], "discovering")
        self.assertEqual(row["attempts"], 2)
        self.assertEqual(
            row["counts"], {"input_bytes": 123, "output_bytes": 456, "processed": 7}
        )
        self.assertEqual(row["inventory"], inventory)

    def test_five_workers_claim_distinct_jobs_and_recover_expired_leases(self):
        control = catalog(self)
        for _ in range(6):
            region_request(control)
        barrier = Barrier(5)

        def take_job():
            barrier.wait(timeout=10)
            return claim(control)

        with ThreadPoolExecutor(max_workers=5) as pool:
            claimed = list(pool.map(lambda _: take_job(), range(5)))
        self.assertTrue(all(claimed))
        self.assertEqual(len({job[0] for job in claimed}), 5)
        self.assertEqual(len({job[1] for job in claimed}), 5)
        counts = control.execute(
            "SELECT state,count(*) AS n FROM atlas_region_requests GROUP BY state"
        ).fetchall()
        self.assertEqual(
            {row["state"]: row["n"] for row in counts}, {"queued": 1, "discovering": 5}
        )
        self.assertTrue(queue_health(control)[0])

        control.execute(
            "UPDATE atlas_region_requests SET state='ready',lease_token=NULL,lease_expires_at=NULL WHERE id=?",
            (claimed[0][0],),
        )
        sixth = claim(control)
        self.assertIsNotNone(sixth)
        assert sixth is not None
        self.assertNotIn(sixth[0], {job[0] for job in claimed})
        outstanding, next_expiry = queue_health(control)
        self.assertFalse(outstanding)
        self.assertIsNotNone(next_expiry)

        control.execute(
            f"UPDATE atlas_region_requests SET lease_expires_at={at('-1 seconds')} WHERE id=?",
            (sixth[0],),
        )
        self.assertTrue(queue_health(control)[0])
        recovered = claim(control)
        assert recovered is not None
        self.assertEqual(recovered[0], sixth[0])
        self.assertNotEqual(recovered[1], sixth[1])

        control.execute(
            f"UPDATE atlas_region_requests SET attempts=3,lease_expires_at={at('-1 seconds')} WHERE id=?",
            (claimed[1][0],),
        )
        self.assertTrue(queue_health(control)[0])
        self.assertIsNone(claim(control))
        self.assertEqual(
            control.execute(
                "SELECT state FROM atlas_region_requests WHERE id=?", (claimed[1][0],)
            ).fetchone()["state"],
            "failed",
        )
        self.assertFalse(queue_health(control)[0])

    def test_canceled_lease_cannot_publish_or_restart(self):
        connection = catalog(self)
        token = str(uuid4())
        request_id = region_request(
            connection,
            state="processing",
            token=token,
            lease="+1 minutes",
            attempts=1,
            counts={"input_bytes": 10},
        )
        previous = generation(connection, request_id, [str(uuid4())])
        connection.execute(
            "UPDATE atlas_region_requests SET published_generation_id=? WHERE id=?",
            (previous, request_id),
        )
        quota = Budget(connection, request_id, token)
        connection.execute(
            "UPDATE atlas_region_requests SET state='canceled',lease_token=NULL,lease_expires_at=NULL WHERE id=?",
            (request_id,),
        )
        for operation in (
            quota.check,
            lambda: quota.charge("input_bytes", 1),
            lambda: quota.stage("publishing"),
            lambda: publish_generation(
                connection, quota, request_id, token, "new", [], [str(uuid4())], 1
            ),
        ):
            with self.assertRaises(LeaseLost):
                operation()
        finish(connection, request_id, token, "failed", "Stopped")
        self.assertIsNone(claim(connection))
        row = connection.execute(
            "SELECT state,counts,published_generation_id,attempts FROM atlas_region_requests WHERE id=?",
            (request_id,),
        ).fetchone()
        self.assertEqual(row["state"], "canceled")
        self.assertEqual(row["published_generation_id"], previous)
        self.assertEqual(row["counts"]["input_bytes"], 10)
        self.assertEqual(row["attempts"], 1)
        self.assertEqual(
            connection.execute(
                "SELECT count(*) AS n FROM atlas_region_generations"
            ).fetchone()["n"],
            1,
        )

    def test_empty_refresh_keeps_last_good_generation_and_enforces_budget(self):
        connection = catalog(self)
        token = str(uuid4())
        request_id = region_request(
            connection, state="publishing", token=token, lease="+1 minutes"
        )
        previous = generation(connection, request_id, [str(uuid4())])
        connection.execute(
            "UPDATE atlas_region_requests SET published_generation_id=? WHERE id=?",
            (previous, request_id),
        )
        quota = Budget(connection, request_id, token)
        quota.charge("input_bytes", 512 * 1024**2 + 10)
        with self.assertRaises(WorkLimit):
            quota.charge("input_bytes", INPUT_LIMIT)
        quota.charge("output_bytes", OUTPUT_LIMIT)
        with self.assertRaises(WorkLimit):
            quota.charge("output_bytes", 1)
        publish_generation(connection, quota, request_id, token, "new", [], [], 0)
        row = connection.execute(
            "SELECT * FROM atlas_region_requests WHERE id=?", (request_id,)
        ).fetchone()
        self.assertEqual(row["state"], "empty")
        self.assertEqual(row["published_generation_id"], previous)
        self.assertEqual(row["counts"]["input_bytes"], 512 * 1024**2 + 10)
        self.assertEqual(row["counts"]["snapshots"], 0)
        with self.assertRaises(LeaseLost):
            quota.check()

    def test_unstorable_candidates_publish_the_imagery_with_a_failed_run(self):
        connection = catalog(self)
        token = str(uuid4())
        request_id = region_request(
            connection, state="publishing", token=token, lease="+1 minutes"
        )
        quota = Budget(connection, request_id, token)
        run = {
            "id": str(uuid4()),
            "request_id": request_id,
            "algorithm_version": "test",
            "ranker": "test",
            "frame_hash": "frames",
            "frame_count": 2,
            "status": "complete",
            "summary": {"candidates": 1},
        }
        # A candidate without required fields fails its insert, which rolls back the whole first batch.
        detection = {"run": run, "candidates": [{"candidate_key": "a", "evidence": {}}]}
        snapshot = str(uuid4())
        with (
            patch("database.CANDIDATE_COLUMNS", ("candidate_key",)),
            patch("worker.logger.warning"),
        ):
            publish_generation(
                connection,
                quota,
                request_id,
                token,
                "new",
                [],
                [snapshot],
                1,
                detection=detection,
            )
        row = connection.execute(
            "SELECT state,published_generation_id FROM atlas_region_requests WHERE id=?",
            (request_id,),
        ).fetchone()
        self.assertEqual(row["state"], "ready")
        stored = connection.execute(
            "SELECT status,summary,generation_id FROM atlas_candidate_runs"
        ).fetchall()
        self.assertEqual(len(stored), 1)
        self.assertEqual(stored[0]["status"], "failed")
        self.assertEqual(stored[0]["generation_id"], row["published_generation_id"])
        self.assertEqual(stored[0]["summary"]["reason"], "error")
        self.assertEqual(
            connection.execute("SELECT count(*) AS n FROM atlas_candidates").fetchone()[
                "n"
            ],
            0,
        )


if __name__ == "__main__":
    unittest.main()
