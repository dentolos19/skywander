"""Catch-up decisions and CI publication safeguards."""

import json
import os
import shutil
import subprocess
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
                    self.assertEqual(json.loads((directory / "atlas-summary.json").read_text()), counts)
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
        workflow = yaml.load((ROOT / ".github/workflows/deploy.yml").read_text(), Loader=yaml.BaseLoader)
        self.assertFalse((ROOT / ".github/workflows/pipeline.yml").exists())
        self.assertEqual(workflow["on"]["push"]["branches"], ["main"])
        self.assertEqual(workflow["on"]["schedule"], [{"cron": "0 0 * * 1"}])
        pipeline_only = workflow["on"]["workflow_dispatch"]["inputs"]["pipeline_only"]
        self.assertEqual(pipeline_only["type"], "boolean")
        self.assertEqual(pipeline_only["default"], "false")
        self.assertEqual(workflow["permissions"], {"actions": "write", "contents": "read"})
        self.assertEqual(workflow["concurrency"]["cancel-in-progress"], "false")
        self.assertEqual(workflow["concurrency"]["group"], "Sky Pipeline")
        self.assertEqual(workflow["concurrency"]["queue"], "max")
        deploy = workflow["jobs"]["deploy"]
        self.assertEqual(deploy["if"], "github.event_name != 'schedule' && !inputs.pipeline_only")
        self.assertEqual(deploy["environment"], "Production")
        self.assertNotIn("timeout-minutes", deploy)
        self.assertIn("just deploy", [step.get("run") for step in deploy["steps"]])
        job = workflow["jobs"]["generate"]
        self.assertEqual(job["needs"], "deploy")
        self.assertEqual(
            job["if"], "${{ !cancelled() && (needs.deploy.result == 'success' || needs.deploy.result == 'skipped') }}"
        )
        self.assertEqual(job["environment"], "Production")
        self.assertNotIn("CLOUDFLARE_API_TOKEN", job["env"])
        self.assertNotIn("timeout-minutes", job)
        steps = job["steps"]
        migrate = next(step for step in steps if step["name"] == "Migrate Database")
        pipeline = next(step for step in steps if step.get("id") == "pipeline")
        self.assertNotIn("just deploy", [step.get("run") for step in steps])
        self.assertLess(steps.index(migrate), steps.index(pipeline))
        self.assertEqual(pipeline["run"], "uv run --locked python scripts/run.py")
        cache = next(step for step in steps if step.get("id") == "source-cache")
        self.assertEqual(cache["with"]["path"].splitlines(), [".tmp/atlas-cache/*.fits", ".tmp/atlas-cache/*.sha256"])
        continuation = steps[-1]
        self.assertEqual(continuation["if"], "success() && steps.pipeline.outputs.catchup == 'true'")
        self.assertEqual(
            continuation["run"], 'gh workflow run deploy.yml --ref "$GITHUB_REF_NAME" -f pipeline_only=true'
        )
        self.assertEqual(continuation["env"]["GH_TOKEN"], "${{ github.token }}")
        self.assertEqual(steps[-2]["name"], "Save Cutouts")
        self.assertEqual(steps[-2]["if"], "always() && !cancelled() && steps.source-cache.outcome == 'success'")

    @unittest.skipUnless(shutil.which("just"), "Requires Just")
    def test_local_services_skip_ci(self):
        with tempfile.TemporaryDirectory(dir=ROOT / ".tmp") as temp:
            directory = Path(temp)
            log = directory / "commands"
            for command in ("docker", "bun", "uv"):
                path = directory / command
                path.write_text('#!/bin/sh\nprintf "%s %s\\n" "${0##*/}" "$*" >> "$WORKFLOW_TEST_LOG"\n')
                path.chmod(0o755)
            for ci in (None, "false", "true"):
                environment = {
                    **os.environ,
                    "PATH": f"{directory}{os.pathsep}{os.environ['PATH']}",
                    "WORKFLOW_TEST_LOG": str(log),
                }
                environment.pop("CI", None)
                if ci is not None:
                    environment["CI"] = ci
                for recipe in ("compose", "decompose", "migrate", "test", "start", "generate"):
                    with self.subTest(ci=ci, recipe=recipe):
                        log.write_text("")
                        subprocess.run(
                            ["just", "--no-dotenv", "--justfile", str(ROOT / "Justfile"), recipe],
                            env=environment,
                            check=True,
                            capture_output=True,
                            text=True,
                        )
                        docker = [line for line in log.read_text().splitlines() if line.startswith("docker ")]
                        expected = []
                        if ci != "true":
                            if recipe != "decompose":
                                expected.append("docker compose up --detach --wait")
                            if recipe in ("decompose", "start", "generate", "migrate", "test"):
                                expected.append("docker compose down")
                        self.assertEqual(docker, expected)


if __name__ == "__main__":
    unittest.main()
