"""Worker packaging and deployment safeguards."""

import json
import unittest
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
WORKFLOWS = ROOT / ".github/workflows"


def load(path: Path):
    return yaml.load(path.read_text(), Loader=yaml.BaseLoader)


class WorkflowTests(unittest.TestCase):
    def test_deployment_runs_alchemy_after_the_quality_gate(self):
        self.assertFalse((WORKFLOWS / "generate.yml").exists())
        self.assertFalse((WORKFLOWS / "pipeline.yml").exists())
        deployment = load(WORKFLOWS / "deploy.yml")
        self.assertEqual(deployment["on"]["push"]["branches"], ["main"])
        self.assertEqual(deployment["permissions"], {"contents": "read"})
        self.assertEqual(deployment["concurrency"]["cancel-in-progress"], "false")
        self.assertEqual(set(deployment["jobs"]), {"test", "deploy"})
        deploy = deployment["jobs"]["deploy"]
        self.assertEqual(deploy["needs"], "test")
        self.assertEqual(deploy["environment"], "Production")
        # The app has no secrets, so the deployment needs no OIDC token.
        self.assertEqual(deploy["permissions"], {"contents": "read"})
        self.assertEqual(
            set(deploy["env"]),
            {
                "ALCHEMY_PASSWORD",
                "CLOUDFLARE_ACCOUNT_ID",
                "CLOUDFLARE_API_TOKEN",
            },
        )
        # Drift found before a deploy is repaired first, so stale saved state heals on the next deploy.
        self.assertEqual(deploy["steps"][-1]["run"], "just deploy --yes --detect-drift")
        package = json.loads((ROOT / "package.json").read_text())
        patch = package["patchedDependencies"]["@alchemy.run/cloudflare@2.0.0-beta.88"]
        # A rolling container rollout outlasts Alchemy's minute-long wait, so the patch waits up to ten minutes.
        self.assertIn("times: 300,", (ROOT / patch).read_text())

    def test_drift_check_reports_without_repairing(self):
        drift = load(WORKFLOWS / "drift.yml")
        deployment = load(WORKFLOWS / "deploy.yml")
        self.assertEqual(drift["on"]["schedule"], [{"cron": "0 0 * * sat"}])
        self.assertIn("workflow_dispatch", drift["on"])
        self.assertEqual(drift["permissions"], {"contents": "read"})
        self.assertEqual(drift["concurrency"]["group"], "Drift-${{ github.ref_name }}")
        self.assertEqual(drift["concurrency"]["cancel-in-progress"], "false")
        self.assertEqual(set(drift["jobs"]), {"drift"})
        job = drift["jobs"]["drift"]
        self.assertNotIn("environment", job)
        self.assertEqual(job["permissions"], {"contents": "read"})
        self.assertEqual(job["env"], deployment["jobs"]["deploy"]["env"])
        # Pinned setup actions match the deployment, and checkout keeps no credentials.
        uses = [step["uses"] for step in job["steps"] if "uses" in step]
        self.assertEqual(
            uses,
            [
                step["uses"]
                for step in deployment["jobs"]["deploy"]["steps"]
                if "uses" in step
            ],
        )
        self.assertEqual(job["steps"][0]["with"], {"persist-credentials": "false"})
        self.assertEqual(
            [step["run"] for step in job["steps"] if "run" in step],
            ["just install", "just drift"],
        )
        justfile = (ROOT / "Justfile").read_text()
        self.assertRegex(
            justfile,
            r"(?m)^drift:\n    bun x alchemy drift --stage \{\{ quote\(stage\) \}\} --no-input$",
        )
        for flag in ("--repair", "--yes"):
            self.assertNotIn(flag, (WORKFLOWS / "drift.yml").read_text())
            self.assertNotRegex(justfile, rf"(?m)^drift:\n.*{flag}")

    def test_production_data_is_protected_and_the_container_rolls_out_gradually(self):
        source = (ROOT / "alchemy.run.ts").read_text()
        self.assertIn("Alchemy.RemovalPolicy.protect(", source)
        self.assertEqual(source.count(".pipe(protectProduction)"), 3)
        self.assertIn('rollout: { strategy: "rolling", stepPercentage: 25 }', source)
        self.assertIn("observability: { logs: { enabled: true } }", source)
        self.assertRegex(source, r"observability: \{\s+enabled: true,")
        self.assertRegex(
            source,
            r'THROTTLE: Cloudflare\.RateLimit\("THROTTLE", \{ namespaceId: 1601,',
        )

    def test_workflows_hold_no_data_credentials_and_never_process_images(self):
        for path in WORKFLOWS.glob("*.y*ml"):
            text = path.read_text()
            for name in ("AWS_", "DATABASE_URL", "NEON_"):
                self.assertNotIn(name, text, path.name)
            for job in load(path).get("jobs", {}).values():
                for step in job.get("steps", []):
                    command = step.get("run", "")
                    self.assertNotIn("src/backend/worker.py", command, path.name)
                    self.assertNotIn("just worker", command, path.name)
                    self.assertNotIn("just index", command, path.name)

    def test_python_runs_only_in_the_backend_container(self):
        justfile = (ROOT / "Justfile").read_text()
        self.assertNotIn("docker compose", justfile)
        self.assertNotIn("SKYWANDER_DATA_URL", justfile)
        for recipe in ("worker", "index"):
            self.assertNotRegex(justfile, rf"(?m)^{recipe}\b")
        self.assertFalse((ROOT / "src/routes/api/internal").exists())
        self.assertRegex(justfile, r"(?m)^deploy \*args: install$")

    def test_development_certificate_never_reaches_deployed_stages(self):
        source = (ROOT / "alchemy.run.ts").read_text()
        self.assertRegex(
            source, r"\.\.\.\(development && [^?]+\?\s*\{ ATLAS_DEV_CA_PEM"
        )
        self.assertIn('crons: development ? [] : ["0 0 * * mon"]', source)
        self.assertIn("maxInstances: 10", source)


if __name__ == "__main__":
    unittest.main()
