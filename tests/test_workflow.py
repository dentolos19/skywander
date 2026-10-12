"""Catch-up decisions and CI publication safeguards."""

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from run import report

ROOT = Path(__file__).resolve().parents[1]


class WorkflowTests(unittest.TestCase):
    def test_catchup_requires_successful_progress(self):
        with tempfile.TemporaryDirectory(dir=ROOT / ".tmp") as temp:
            directory = Path(temp)
            output = directory / "output"
            summary = directory / "summary"
            cases = (
                ({"assessed": 38, "rejected": 62, "deferred": 1093, "failed": 0}, True),
                ({"assessed": 0, "rejected": 100, "deferred": 1093, "failed": 0}, True),
                ({"assessed": 100, "rejected": 0, "deferred": 0, "failed": 0}, False),
                ({"assessed": 0, "rejected": 0, "deferred": 100, "failed": 0}, False),
                ({"assessed": 99, "rejected": 0, "deferred": 100, "failed": 1}, False),
                ({"assessed": 0, "rejected": 0, "deferred": 0, "failed": 0}, False),
            )
            for counts, expected in cases:
                counts = {"published": 0, "comparisons_ready": 0, **counts}
                with (
                    self.subTest(counts=counts),
                    patch.dict(os.environ, {"GITHUB_OUTPUT": str(output), "GITHUB_STEP_SUMMARY": str(summary)}),
                ):
                    output.write_text("previous=value\n")
                    summary.write_text("Previous summary.\n")
                    report(counts, directory)
                    self.assertEqual(output.read_text(), f"previous=value\ncatchup={str(expected).lower()}\n")
                    self.assertEqual(json.loads((directory / "sky-summary.json").read_text()), counts)
                    self.assertIn("Previous summary.", summary.read_text())
                    self.assertIn(f"| deferred | {counts['deferred']} |", summary.read_text())
                    if counts["failed"]:
                        self.assertIn("Catch-up stopped", summary.read_text())
                    elif not counts["deferred"]:
                        self.assertIn("no suitable weekly comparison", summary.read_text())

    def test_ready_catalog_rerun(self):
        with tempfile.TemporaryDirectory(dir=ROOT / ".tmp") as temp:
            directory = Path(temp)
            summary = directory / "summary"
            with patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": str(summary), "GITHUB_OUTPUT": ""}):
                report(
                    {"assessed": 0, "rejected": 0, "published": 0, "deferred": 0, "failed": 0, "comparisons_ready": 2},
                    directory,
                )
            self.assertIn("Processing complete", summary.read_text())
            self.assertIn("| comparisons_ready | 2 |", summary.read_text())

    def test_workflow_publication_guards(self):
        workflow = yaml.load((ROOT / ".github/workflows/pipeline.yml").read_text(), Loader=yaml.BaseLoader)
        self.assertEqual(workflow["permissions"], {"actions": "write", "contents": "read"})
        self.assertEqual(workflow["concurrency"]["cancel-in-progress"], "false")
        self.assertEqual(workflow["concurrency"]["group"], "${{ github.workflow }}")
        job = workflow["jobs"]["generate"]
        self.assertEqual(job["timeout-minutes"], "60")
        steps = job["steps"]
        pipeline = next(step for step in steps if step.get("id") == "pipeline")
        self.assertEqual(pipeline["run"], "uv run --locked python scripts/run.py")
        continuation = steps[-1]
        self.assertEqual(continuation["if"], "success() && steps.pipeline.outputs.catchup == 'true'")
        self.assertEqual(continuation["run"], 'gh workflow run pipeline.yml --ref "$GITHUB_REF_NAME"')
        self.assertEqual(continuation["env"]["GH_TOKEN"], "${{ github.token }}")
        self.assertEqual(steps[-2]["name"], "Save Cutouts")


if __name__ == "__main__":
    unittest.main()
