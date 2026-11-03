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
                    patch.dict(
                        os.environ,
                        {
                            "GITHUB_OUTPUT": str(output),
                            "GITHUB_STEP_SUMMARY": str(summary),
                        },
                    ),
                ):
                    output.write_text("previous=value\n")
                    summary.write_text("Previous summary.\n")
                    report(counts, directory)
                    self.assertEqual(
                        output.read_text(),
                        f"previous=value\ncatchup={str(expected).lower()}\n",
                    )
                    self.assertEqual(
                        json.loads((directory / "atlas-summary.json").read_text()),
                        counts,
                    )
                    self.assertIn("Previous summary.", summary.read_text())
                    self.assertIn(
                        f"| deferred | {counts['deferred']} |", summary.read_text()
                    )
                    if counts["failed"]:
                        self.assertIn("Catch-up stopped", summary.read_text())
                    elif not counts["deferred"]:
                        self.assertIn(
                            "no suitable weekly comparison", summary.read_text()
                        )

    def test_ready_catalog_rerun(self):
        with tempfile.TemporaryDirectory(dir=ROOT / ".tmp") as temp:
            directory = Path(temp)
            summary = directory / "summary"
            with patch.dict(
                os.environ, {"GITHUB_STEP_SUMMARY": str(summary), "GITHUB_OUTPUT": ""}
            ):
                report(
                    {
                        "assessed": 0,
                        "rejected": 0,
                        "published": 0,
                        "deferred": 0,
                        "failed": 0,
                        "comparisons_ready": 2,
                    },
                    directory,
                )
            self.assertIn("Processing complete", summary.read_text())
            self.assertIn("| comparisons_ready | 2 |", summary.read_text())

    def test_workflow_publication_guards(self):
        deployment = yaml.load(
            (ROOT / ".github/workflows/deploy.yml").read_text(), Loader=yaml.BaseLoader
        )
        generation = yaml.load(
            (ROOT / ".github/workflows/generate.yml").read_text(),
            Loader=yaml.BaseLoader,
        )
        self.assertFalse((ROOT / ".github/workflows/pipeline.yml").exists())
        self.assertNotEqual(deployment["name"], generation["name"])
        for workflow in (deployment, generation):
            self.assertEqual(workflow["on"]["push"]["branches"], ["main"])
            self.assertEqual(set(workflow["on"]), {"push", "workflow_dispatch"})
            if workflow is deployment:
                self.assertFalse(workflow["on"]["workflow_dispatch"])
            else:
                self.assertEqual(
                    workflow["on"]["workflow_dispatch"]["inputs"]["workload"][
                        "options"
                    ],
                    ["all", "atlas", "moving"],
                )
            self.assertEqual(
                workflow["concurrency"]["cancel-in-progress"],
                "true" if workflow is deployment else "false",
            )
            self.assertEqual(
                workflow["concurrency"]["group"],
                "${{ github.workflow }}-${{ github.ref_name }}",
            )
        self.assertEqual(deployment["permissions"], {"contents": "read"})
        self.assertEqual(
            generation["permissions"], {"actions": "write", "contents": "read"}
        )
        self.assertEqual(set(deployment["jobs"]), {"deploy"})
        self.assertEqual(set(generation["jobs"]), {"generate"})
        deploy = deployment["jobs"]["deploy"]
        self.assertNotIn("if", deploy)
        self.assertEqual(deploy["environment"], "Production")
        self.assertNotIn("timeout-minutes", deploy)
        self.assertIn("just deploy", [step.get("run") for step in deploy["steps"]])
        self.assertNotIn("just migrate", [step.get("run") for step in deploy["steps"]])
        secret_file = next(
            step for step in deploy["steps"] if step["name"] == "Download Secrets"
        )
        self.assertEqual(
            secret_file["with"],
            {
                f"envkey_{name}": f"${{{{ toJSON(secrets.{name}) }}}}"
                for name in (
                    "AWS_ACCESS_KEY_ID",
                    "AWS_ENDPOINT_URL_S3",
                    "AWS_REGION",
                    "AWS_SECRET_ACCESS_KEY",
                    "DATABASE_URL",
                )
            },
        )
        deploy_step = next(
            step for step in deploy["steps"] if step.get("run") == "just deploy"
        )
        self.assertLess(
            deploy["steps"].index(secret_file), deploy["steps"].index(deploy_step)
        )
        self.assertFalse(
            any("workflow run" in step.get("run", "") for step in deploy["steps"])
        )
        job = generation["jobs"]["generate"]
        self.assertNotIn("needs", job)
        self.assertNotIn("if", job)
        self.assertEqual(job["environment"], "Production")
        self.assertNotIn("CLOUDFLARE_ACCOUNT_ID", job["env"])
        self.assertNotIn("CLOUDFLARE_API_TOKEN", job["env"])
        self.assertNotIn("timeout-minutes", job)
        for current in (deploy, job):
            dependency_cache = next(
                step
                for step in current["steps"]
                if step["name"] == "Cache Bun Dependencies"
            )
            self.assertEqual(dependency_cache["uses"], "actions/cache@v4")
            self.assertEqual(dependency_cache["with"]["path"], "~/.bun/install/cache")
            self.assertEqual(
                dependency_cache["with"]["key"],
                "bun-${{ runner.os }}-${{ runner.arch }}-${{ hashFiles('bun.lock') }}",
            )
            self.assertEqual(
                dependency_cache["with"]["restore-keys"],
                "bun-${{ runner.os }}-${{ runner.arch }}-",
            )
            setup_uv = next(
                step for step in current["steps"] if step["name"] == "Setup uv"
            )
            self.assertEqual(setup_uv["with"]["enable-cache"], "true")
            install = next(
                step
                for step in current["steps"]
                if step.get("run") in ("just install", "just deploy")
            )
            self.assertLess(
                current["steps"].index(dependency_cache),
                current["steps"].index(install),
            )
        steps = job["steps"]
        migrate = next(step for step in steps if step["name"] == "Migrate Database")
        pipeline = next(step for step in steps if step.get("id") == "pipeline")
        self.assertNotIn("just deploy", [step.get("run") for step in steps])
        self.assertLess(steps.index(migrate), steps.index(pipeline))
        self.assertIn(
            "uv run --locked python scripts/run.py --${{ matrix.workload }}-only",
            pipeline["run"],
        )
        cache = next(step for step in steps if step.get("id") == "source-cache")
        self.assertEqual(
            cache["with"]["path"].splitlines(),
            [".tmp/atlas-cache/*.fits", ".tmp/atlas-cache/*.sha256"],
        )
        self.assertEqual(
            cache["with"]["key"],
            "atlas-cutouts-v1-${{ runner.os }}-${{ github.run_id }}-${{ github.run_attempt }}-${{ matrix.workload }}",
        )
        self.assertEqual(
            cache["with"]["restore-keys"], "atlas-cutouts-v1-${{ runner.os }}-"
        )
        self.assertLess(steps.index(cache), steps.index(pipeline))
        save = next(step for step in steps if step["name"] == "Save Cutouts")
        self.assertEqual(save["uses"], "actions/cache/save@v4")
        self.assertEqual(save["with"]["path"], cache["with"]["path"])
        self.assertEqual(
            save["with"]["key"], "${{ steps.source-cache.outputs.cache-primary-key }}"
        )
        self.assertLess(steps.index(pipeline), steps.index(save))
        continuation = steps[-1]
        self.assertEqual(
            continuation["if"], "success() && steps.pipeline.outputs.catchup == 'true'"
        )
        self.assertEqual(
            continuation["run"],
            'gh workflow run generate.yml --ref "$GITHUB_REF_NAME" -f workload="${{ matrix.workload }}"',
        )
        self.assertEqual(continuation["env"]["GH_TOKEN"], "${{ github.token }}")
        self.assertEqual(steps[-2]["name"], "Save Cutouts")
        self.assertEqual(
            steps[-2]["if"],
            "always() && !cancelled() && steps.source-cache.outcome == 'success'",
        )

    @unittest.skipUnless(shutil.which("just"), "Requires Just")
    def test_deploy_migrates_before_upload(self):
        with tempfile.TemporaryDirectory(dir=ROOT / ".tmp") as temp:
            directory = Path(temp)
            (directory / "Justfile").write_text((ROOT / "Justfile").read_text())
            (directory / ".env.production").write_text(
                "\n".join(
                    f"{name}=fixture"
                    for name in (
                        "AWS_ACCESS_KEY_ID",
                        "AWS_ENDPOINT_URL_S3",
                        "AWS_REGION",
                        "AWS_SECRET_ACCESS_KEY",
                        "DATABASE_URL",
                    )
                )
                + "\n"
            )
            log = directory / "commands"
            for command in ("docker", "bun", "uv"):
                path = directory / command
                path.write_text(
                    '#!/bin/sh\nprintf "%s %s\\n" "${0##*/}" "$*" >> "$WORKFLOW_TEST_LOG"\n'
                    'if [ "${0##*/}:$1:$2" = "bun:run:db:migrate" ]; then exit "${MIGRATION_EXIT:-0}"; fi\n'
                )
                path.chmod(0o755)
            for migration_exit in (0, 17):
                with self.subTest(migration_exit=migration_exit):
                    log.write_text("")
                    result = subprocess.run(
                        ["just", "--no-deps", "environment=production", "deploy"],
                        cwd=directory,
                        check=False,
                        env={
                            **os.environ,
                            "CI": "false",
                            "PATH": f"{directory}{os.pathsep}{os.environ['PATH']}",
                            "WORKFLOW_TEST_LOG": str(log),
                            "MIGRATION_EXIT": str(migration_exit),
                        },
                        capture_output=True,
                        text=True,
                    )
                    commands = log.read_text().splitlines()
                    self.assertFalse(
                        any(line.startswith("docker ") for line in commands)
                    )
                    self.assertEqual(commands[0], "bun run db:migrate")
                    if migration_exit:
                        self.assertNotEqual(result.returncode, 0)
                        self.assertEqual(commands, ["bun run db:migrate"])
                    else:
                        self.assertEqual(result.returncode, 0, result.stderr)
                        self.assertEqual(
                            commands[1],
                            "bun run deploy --prebuilt --secrets-file .env.production",
                        )

    @unittest.skipUnless(shutil.which("just"), "Requires Just")
    def test_local_services_skip_ci(self):
        with tempfile.TemporaryDirectory(dir=ROOT / ".tmp") as temp:
            directory = Path(temp)
            log = directory / "commands"
            for command in ("docker", "bun", "uv"):
                path = directory / command
                path.write_text(
                    '#!/bin/sh\nprintf "%s %s\\n" "${0##*/}" "$*" >> "$WORKFLOW_TEST_LOG"\n'
                )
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
                for recipe in (
                    "compose",
                    "decompose",
                    "migrate",
                    "test",
                    "start",
                    "generate",
                ):
                    with self.subTest(ci=ci, recipe=recipe):
                        log.write_text("")
                        subprocess.run(
                            [
                                "just",
                                "--no-dotenv",
                                "--justfile",
                                str(ROOT / "Justfile"),
                                recipe,
                            ],
                            env=environment,
                            check=True,
                            capture_output=True,
                            text=True,
                        )
                        docker = [
                            line
                            for line in log.read_text().splitlines()
                            if line.startswith("docker ")
                        ]
                        expected = []
                        if ci != "true":
                            if recipe != "decompose":
                                expected.append("docker compose up --detach --wait")
                            if recipe in (
                                "decompose",
                                "start",
                                "generate",
                                "migrate",
                                "test",
                            ):
                                expected.append("docker compose down")
                        self.assertEqual(docker, expected)


if __name__ == "__main__":
    unittest.main()
