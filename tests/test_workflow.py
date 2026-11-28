"""Worker packaging and deployment safeguards."""

import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src-worker"))

ROOT = Path(__file__).resolve().parents[1]


class WorkflowTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "Requires Node.js")
    def test_local_ca_binding_is_excluded_from_production(self):
        with tempfile.TemporaryDirectory(dir=ROOT / ".tmp") as temp:
            directory = Path(temp)
            (directory / ".tmp").mkdir()
            (directory / ".tmp" / "gateway-local-ca.crt").write_text("local-ca")
            shutil.copy(
                ROOT / "cloudflare.config.ts", directory / "cloudflare.config.ts"
            )
            script = """
import assert from 'node:assert/strict';
import {loadAndParseConfig, registerConfigHooks} from '@cloudflare/config';
registerConfigHooks();
const secrets = ['AWS_ACCESS_KEY_ID','AWS_ENDPOINT_URL_S3','AWS_REGION','AWS_SECRET_ACCESS_KEY','DATABASE_URL'];
for (const mode of ['development', 'production']) {
  const {result} = await loadAndParseConfig(process.argv[1], {mode, isPreview:false});
  if (!result.success) throw result.error;
  assert.equal(result.data.containers[0].maxInstances, 10);
  assert.equal(Object.hasOwn(result.data.worker.env, 'ATLAS_DEV_CA_PEM'), mode === 'development');
  assert.deepEqual(result.data.worker.domains, [{hostname:'tekong.dennise.me',production:true,previews:false}]);
  assert.deepEqual(
    result.data.worker.triggers,
    mode === 'production' ? [{type:'scheduled', schedule:'0 0 * * mon'}] : [],
  );
}
for (const options of [{mode:'preview',isPreview:false},{mode:'production',isPreview:true}]) {
  await assert.rejects(loadAndParseConfig(process.argv[1], options), /Preview deployments are disabled/);
}
"""
            subprocess.run(
                [
                    "node",
                    "--input-type=module",
                    "-e",
                    script,
                    str(directory / "cloudflare.config.ts"),
                ],
                cwd=ROOT,
                check=True,
                capture_output=True,
                text=True,
            )

    def test_deployment_workflow_does_not_generate_images(self):
        workflows = ROOT / ".github/workflows"
        self.assertFalse((workflows / "generate.yml").exists())
        self.assertFalse((workflows / "pipeline.yml").exists())
        deployment = yaml.load(
            (workflows / "deploy.yml").read_text(), Loader=yaml.BaseLoader
        )
        self.assertEqual(deployment["on"]["push"]["branches"], ["main"])
        self.assertEqual(set(deployment["on"]), {"push", "workflow_dispatch"})
        self.assertFalse(deployment["on"]["workflow_dispatch"])
        self.assertEqual(deployment["concurrency"]["cancel-in-progress"], "true")
        self.assertEqual(
            deployment["concurrency"]["group"],
            "${{ github.workflow }}-${{ github.ref_name }}",
        )
        self.assertEqual(deployment["permissions"], {"contents": "read"})
        self.assertEqual(set(deployment["jobs"]), {"deploy"})
        deploy = deployment["jobs"]["deploy"]
        self.assertNotIn("if", deploy)
        self.assertEqual(
            deploy["environment"]["name"],
            "Production",
        )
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
        for path in workflows.glob("*.y*ml"):
            workflow = yaml.load(path.read_text(), Loader=yaml.BaseLoader)
            for job in workflow.get("jobs", {}).values():
                for step in job.get("steps", []):
                    command = step.get("run", "")
                    self.assertNotIn("scripts/run.py", command, path.name)
                    self.assertNotIn("src-worker/worker.py", command, path.name)
                    self.assertNotIn("just worker", command, path.name)
                    self.assertNotIn("just generate", command, path.name)
                    self.assertNotIn("gh workflow run generate", command, path.name)

    @unittest.skipUnless(shutil.which("just"), "Requires Just")
    def test_deploy_migrates_before_upload(self):
        with tempfile.TemporaryDirectory(dir=ROOT / ".tmp") as temp:
            directory = Path(temp)
            (directory / "Justfile").write_text((ROOT / "Justfile").read_text())
            secrets = (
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
                + "NEON_API_KEY=must-not-be-uploaded\n"
                + "NEON_PROJECT_ID=must-not-be-uploaded\n"
            )
            for selected in ("production",):
                (directory / f".env.{selected}").write_text(secrets)
            log = directory / "commands"
            for command in ("docker", "bun", "uv"):
                path = directory / command
                path.write_text(
                    '#!/bin/sh\nprintf "%s %s\\n" "${0##*/}" "$*" >> "$WORKFLOW_TEST_LOG"\n'
                    'if [ "${0##*/}:$1:$2" = "bun:run:db:migrate" ]; then exit "${MIGRATION_EXIT:-0}"; fi\n'
                    'if [ "${0##*/}:$1:$2" = "bun:run:deploy" ]; then for arg; do :; done; cp "$arg" "$WORKFLOW_TEST_SECRETS"; fi\n'
                )
                path.chmod(0o755)
            for selected, migration_exit in (
                ("production", 0),
                ("production", 17),
            ):
                with self.subTest(environment=selected, migration_exit=migration_exit):
                    log.write_text("")
                    result = subprocess.run(
                        ["just", f"environment={selected}", "deploy"],
                        cwd=directory,
                        check=False,
                        env={
                            **os.environ,
                            "CI": "false",
                            "PATH": f"{directory}{os.pathsep}{os.environ['PATH']}",
                            "WORKFLOW_TEST_LOG": str(log),
                            "WORKFLOW_TEST_SECRETS": str(
                                directory / "uploaded-secrets"
                            ),
                            "MIGRATION_EXIT": str(migration_exit),
                        },
                        capture_output=True,
                        text=True,
                    )
                    commands = log.read_text().splitlines()
                    self.assertFalse(
                        any(line.startswith("docker ") for line in commands)
                    )
                    self.assertEqual(
                        commands[:3],
                        [
                            "bun install --frozen-lockfile",
                            "uv sync --frozen",
                            "bun run build",
                        ],
                    )
                    del commands[:3]
                    self.assertEqual(commands[0], "bun run db:migrate")
                    if migration_exit:
                        self.assertNotEqual(result.returncode, 0)
                        self.assertEqual(commands, ["bun run db:migrate"])
                    else:
                        self.assertEqual(result.returncode, 0, result.stderr)
                        self.assertTrue(
                            commands[1].startswith(
                                f"bun run deploy --prebuilt --mode {selected} --secrets-file .tmp/worker-secrets."
                            )
                        )
                        uploaded = (directory / "uploaded-secrets").read_text()
                        self.assertNotIn("must-not-be-uploaded", uploaded)
                        self.assertEqual(len(uploaded.splitlines()), 5)
                        self.assertEqual(
                            list((directory / ".tmp").glob("worker-secrets.*")), []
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
                    "worker",
                    "index",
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
                                "migrate",
                                "test",
                            ):
                                expected.append("docker compose down")
                        self.assertEqual(docker, expected)


if __name__ == "__main__":
    unittest.main()
