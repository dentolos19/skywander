import sys
import unittest
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock, patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src/backend"))

from candidate_worker import run_candidates
from region_budget import LeaseLost


class CandidateJobTests(unittest.TestCase):
    def setUp(self):
        self.request, self.generation = str(uuid4()), str(uuid4())
        self.connection, self.quota = MagicMock(), MagicMock()
        self.quota.request_id, self.quota.token = str(uuid4()), str(uuid4())
        self.parent = {
            "parameters": {},
            "region_id": str(uuid4()),
            "inventory_fingerprint": "frozen",
        }
        self.connection.execute.return_value.fetchone.return_value = self.parent
        self.job: dict[str, Any] = {
            "parameters": {
                "request_id": self.request,
                "generation_id": self.generation,
            },
            "inventory": {
                "fingerprint": "frozen",
                "version": "0" * 24,
                "products": [
                    {"observed_at": "2026-01-01T00:00:00+00:00", "etag": "revision"}
                ],
            },
        }
        self.result: dict[str, Any] = {
            "run": {
                "id": str(uuid4()),
                "status": "complete",
                "frame_count": 3,
                "summary": {},
            },
            "candidates": [],
        }

    def execute(self):
        with (
            patch("candidate_worker.region_config", return_value={}),
            patch("candidate_worker.validate_inventory"),
            patch(
                "candidate_worker.detection_sources", side_effect=lambda _, rows: rows
            ),
            patch("candidate_worker.shared_reads"),
            patch("candidate_worker.source_head", return_value="revision") as head,
            patch("candidate_worker.detect_region", return_value=self.result) as detect,
            patch("candidate_worker.queue_candidate_run") as save,
        ):
            run_candidates(
                self.connection, MagicMock(), self.job, self.quota, Path(".tmp")
            )
            return head, detect, save

    def test_publication_uses_frozen_generation_and_product_fence(self):
        _, detect, save = self.execute()
        self.assertFalse(detect.call_args.kwargs["previews"])
        self.assertEqual(detect.call_args.args[2][0]["etag"], "revision")
        batch = self.connection.batch.return_value.__enter__.return_value
        self.quota.fence.assert_called_once_with(batch)
        self.assertIs(save.call_args.args[0], batch)
        self.assertEqual(save.call_args.args[3], self.generation)
        self.assertEqual(save.call_args.kwargs["product_id"], self.quota.request_id)
        publication = next(
            c for c in batch.execute.call_args_list if "SET state='ready'" in c.args[0]
        )
        self.assertEqual(publication.args[1][0]["generation_id"], self.generation)

    def test_mismatched_generation_inventory_cannot_search(self):
        self.job["inventory"]["fingerprint"] = "different"
        with self.assertRaisesRegex(ValueError, "inventory"):
            self.execute()
        self.quota.stage.assert_not_called()

    def test_source_revision_change_cannot_publish(self):
        self.job["inventory"]["products"][0]["etag"] = "different"
        with self.assertRaisesRegex(ValueError, "changed"):
            self.execute()
        self.quota.fence.assert_not_called()

    def test_cancellation_cannot_publish(self):
        self.quota.fence.side_effect = LeaseLost("canceled")
        with self.assertRaises(LeaseLost):
            self.execute()
        batch = self.connection.batch.return_value.__enter__.return_value
        self.assertFalse(
            any(
                "SET state='ready'" in c.args[0]
                for c in (
                    *self.connection.execute.call_args_list,
                    *batch.execute.call_args_list,
                )
            )
        )

    def test_limit_is_recoverable_without_committing_a_run(self):
        self.result["run"].update(
            status="skipped",
            summary={
                "reason": "time_limit",
                "message": "Search reached its time limit.",
            },
        )
        with patch("candidate_worker.finish") as finish:
            _, _, save = self.execute()
        self.assertEqual(finish.call_args.args[3], "limited")
        save.assert_not_called()


if __name__ == "__main__":
    unittest.main()
