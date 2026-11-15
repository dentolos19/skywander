"""Worker packaging and deployment safeguards."""

import json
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
import {loadAndParseConfig, registerConfigHooks, convertToWranglerConfig} from '@cloudflare/config';
registerConfigHooks();
const secrets = ['AWS_ACCESS_KEY_ID','AWS_ENDPOINT_URL_S3','AWS_REGION','AWS_SECRET_ACCESS_KEY','DATABASE_URL'];
for (const key of secrets) process.env[key] = 'preview-fixture';
process.env.NEON_API_KEY = 'must-not-be-uploaded';
for (const [mode, isPreview] of [['development',false], ['production',false], ['preview',true], ['development',true]]) {
  const {result} = await loadAndParseConfig(process.argv[1], {mode, isPreview});
  if (!result.success) throw result.error;
  assert.equal(result.data.containers[0].maxInstances, 5);
  assert.equal(Object.hasOwn(result.data.worker.env, 'ATLAS_DEV_CA_PEM'), mode === 'development' && !isPreview);
  assert.equal(result.data.worker.name, 'tekong');
  assert.equal(result.data.containers[0].name, 'tekong-worker');
  assert.deepEqual(result.data.worker.domains, isPreview ? [] : [
    {hostname:'tekong.dennise.me',production:true,previews:false},
    {hostname:'tekong.dennise.dev',production:false,previews:true},
  ]);
  const converted = convertToWranglerConfig(result.data);
  if (isPreview) {
    const bindings = converted.unsafe.bindings;
    assert.deepEqual(bindings.filter(binding => binding.type === 'secret_text').map(binding => binding.name).sort(), secrets.toSorted());
    for (const binding of bindings.filter(binding => binding.type === 'secret_text')) assert.equal(binding.text, 'preview-fixture');
    assert.deepEqual(bindings.find(binding => binding.name === 'WORKER'), {name:'WORKER',type:'durable_object_namespace',class_name:'Worker'});
    assert.ok(!JSON.stringify(converted).includes('must-not-be-uploaded'));
  }
}
await assert.rejects(loadAndParseConfig(process.argv[1], {mode:'preview',isPreview:false}), /Use cf previews deploy/);
delete process.env.DATABASE_URL;
await assert.rejects(loadAndParseConfig(process.argv[1], {mode:'preview',isPreview:true}), /Missing preview secret: DATABASE_URL/);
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
        self.assertFalse(deployment["on"]["push"])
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
        self.assertEqual(deploy["if"], "github.ref_type == 'branch'")
        self.assertEqual(
            deploy["environment"]["name"],
            "${{ github.ref_name == 'main' && 'Production' || 'Preview' }}",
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
        self.assertEqual(secret_file["if"], "github.ref_name == 'main'")
        deploy_step = next(
            step for step in deploy["steps"] if step.get("run") == "just deploy"
        )
        self.assertLess(
            deploy["steps"].index(secret_file), deploy["steps"].index(deploy_step)
        )
        self.assertEqual(deploy_step["if"], "github.ref_name == 'main'")
        preview = next(
            step for step in deploy["steps"] if step["name"] == "Deploy Preview Worker"
        )
        self.assertEqual(preview["if"], "github.ref_name != 'main'")
        self.assertEqual(preview["run"], "just environment=preview deploy")
        neon = next(step for step in deploy["steps"] if step.get("id") == "neon")
        self.assertEqual(neon["if"], "github.ref_name != 'main'")
        self.assertEqual(
            neon["with"]["branch_name"], "preview/${{ env.CF_PREVIEW_ID }}"
        )
        self.assertEqual(
            neon["with"]["parent_branch"], "${{ vars.NEON_PARENT_BRANCH_ID }}"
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

    @unittest.skipUnless(shutil.which("node"), "Requires Node.js")
    def test_preview_identity_and_secret_isolation(self):
        deployment = yaml.load(
            (ROOT / ".github/workflows/deploy.yml").read_text(), Loader=yaml.BaseLoader
        )
        steps = {step["name"]: step for step in deployment["jobs"]["deploy"]["steps"]}
        with tempfile.TemporaryDirectory(dir=ROOT / ".tmp") as temp:
            directory = Path(temp)
            (directory / ".tmp").mkdir()
            environment = {
                **os.environ,
                "GITHUB_ENV": str(directory / "github-env"),
                "GITHUB_OUTPUT": str(directory / "github-output"),
                "GITHUB_STEP_SUMMARY": str(directory / "summary"),
                **dict.fromkeys(
                    [
                        "NEON_DATABASE_NAME",
                        "NEON_PARENT_BRANCH_ID",
                        "NEON_PROJECT_ID",
                        "NEON_ROLE_NAME",
                    ],
                    "fixture",
                ),
            }
            gh = directory / "gh"
            gh.write_text(
                '#!/bin/sh\ncase " $* " in *" --jq "*) '
                'echo "--slurp cannot be combined with --jq" >&2; exit 1;; esac\n'
                "printf '%s\\n' \"$PREVIEW_TEST_BRANCHES\"\n"
            )
            gh.chmod(0o755)
            environment.update(
                {
                    "GITHUB_REPOSITORY": "dentolos19/tekong",
                    "GITHUB_SHA": "latest-commit",
                    "PATH": f"{directory}{os.pathsep}{os.environ['PATH']}",
                }
            )
            identities = []
            for branch, expected, others, sha in [
                ("zuhair", "zuhair", [], "latest-commit"),
                (
                    "feature/region-explorer",
                    "feature-region-explorer",
                    [],
                    "latest-commit",
                ),
                (
                    "feature/region-explorer",
                    "feature-region-explorer",
                    [],
                    "next-commit",
                ),
                ("FEATURE/a-b", "feature-a-b", [], "latest-commit"),
                ("x" * 300, None, [], "latest-commit"),
                ("星", None, [], "latest-commit"),
                ("feature/a-b", None, ["feature/a/b"], "latest-commit"),
                ("feature/a-b", None, ["FEATURE/a-b"], "latest-commit"),
                ("zuhair", None, [], "stale-commit"),
            ]:
                for name in ("github-env", "github-output", "summary"):
                    (directory / name).unlink(missing_ok=True)
                head = "latest-commit" if sha == "stale-commit" else sha
                branches = [
                    {"name": name, "commit": {"sha": head}}
                    for name in [branch, *others]
                ]
                result = subprocess.run(
                    ["bash", "-eu", "-c", steps["Configure Preview"]["run"]],
                    cwd=directory,
                    check=False,
                    env={
                        **environment,
                        "BRANCH_NAME": branch,
                        "GITHUB_SHA": sha,
                        "PREVIEW_TEST_BRANCHES": json.dumps(
                            [branches[:1], branches[1:]]
                        ),
                    },
                    capture_output=True,
                    text=True,
                )
                self.assertEqual(
                    result.returncode == 0, expected is not None, result.stderr
                )
                if expected is None:
                    self.assertFalse((directory / "github-env").exists())
                    continue
                values = dict(
                    line.split("=", 1)
                    for line in (directory / "github-env").read_text().splitlines()
                )
                self.assertEqual(values["CF_PREVIEW_NAME"], expected)
                self.assertRegex(values["CF_PREVIEW_ID"], r"^[a-z0-9][a-z0-9-]{0,34}$")
                self.assertIn(
                    f"url=https://{expected}.tekong.dennise.dev",
                    (directory / "github-output").read_text(),
                )
                identities.append(values)
            self.assertEqual(identities[1], identities[2])
            self.assertEqual(
                identities[1]["CF_PREVIEW_ID"], "feature-region-explorer-5fc31f9dfc"
            )

            storage = {
                "AWS_ACCESS_KEY_ID": "preview-key",
                "AWS_ENDPOINT_URL_S3": "https://br-preview.storage.c-1.us-east-2.aws.neon.tech",
                "AWS_REGION": "us-east-2",
                "AWS_SECRET_ACCESS_KEY": "preview-secret",
                "NEON_API_KEY": "must-not-be-uploaded",
                "DATABASE_URL": "must-not-use-cli-default-database",
            }
            script = (
                steps["Download Preview Secrets"]["run"]
                .split("<<'JS'\n", 1)[1]
                .rsplit("\nJS", 1)[0]
            )
            for endpoint, succeeds in [
                (storage["AWS_ENDPOINT_URL_S3"], True),
                ("https://br-production.storage.c-1.us-east-2.aws.neon.tech", False),
            ]:
                storage["AWS_ENDPOINT_URL_S3"] = endpoint
                (directory / ".tmp/neon.env").write_text(
                    "\n".join(
                        f"{key}={json.dumps(value)}" for key, value in storage.items()
                    )
                )
                result = subprocess.run(
                    ["node", "--input-type=module", "-e", script],
                    cwd=directory,
                    env={
                        **environment,
                        "NEON_BRANCH_ID": "br-preview",
                        "PREVIEW_DATABASE_URL": "postgresql://preview:secret@ep-preview.neon.tech/main",
                    },
                    check=False,
                    capture_output=True,
                    text=True,
                )
                self.assertEqual(result.returncode == 0, succeeds, result.stderr)
                if succeeds:
                    contents = (directory / ".env.preview").read_text()
                    self.assertNotIn("must-not", contents)
                    self.assertEqual(len(contents.splitlines()), 5)
                    self.assertIn(
                        'DATABASE_URL="postgresql://preview:secret@ep-preview.neon.tech/main"',
                        contents,
                    )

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
            for selected in ("production", "preview"):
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
                ("preview", 0),
                ("preview", 17),
            ):
                with self.subTest(environment=selected, migration_exit=migration_exit):
                    log.write_text("")
                    result = subprocess.run(
                        ["just", "--no-deps", f"environment={selected}", "deploy"],
                        cwd=directory,
                        check=False,
                        env={
                            **os.environ,
                            "CI": "false",
                            "CF_PREVIEW_NAME": "feature-example",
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
                    if selected == "production":
                        self.assertEqual(commands.pop(0), "bun run build")
                    self.assertEqual(commands[0], "bun run db:migrate")
                    if migration_exit:
                        self.assertNotEqual(result.returncode, 0)
                        self.assertEqual(commands, ["bun run db:migrate"])
                    else:
                        self.assertEqual(result.returncode, 0, result.stderr)
                        if selected == "preview":
                            self.assertEqual(
                                commands[1],
                                "bun x --no-install cf previews deploy feature-example",
                            )
                            continue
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
            for invalid_name in ("", "../main", "x" * 64, "-main", "main-"):
                log.write_text("")
                result = subprocess.run(
                    ["just", "--no-deps", "environment=preview", "deploy"],
                    cwd=directory,
                    check=False,
                    env={
                        **os.environ,
                        "CF_PREVIEW_NAME": invalid_name,
                        "PATH": f"{directory}{os.pathsep}{os.environ['PATH']}",
                        "WORKFLOW_TEST_LOG": str(log),
                    },
                    capture_output=True,
                )
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(log.read_text(), "")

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
