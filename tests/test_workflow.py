"""Worker packaging and deployment safeguards."""

import re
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
        self.assertEqual(deployment["concurrency"]["cancel-in-progress"], "true")
        self.assertEqual(set(deployment["jobs"]), {"test", "deploy"})
        deploy = deployment["jobs"]["deploy"]
        self.assertEqual(deploy["needs"], "test")
        self.assertEqual(deploy["environment"], "Production")
        # Infisical trusts the deployment through GitHub's OIDC token.
        self.assertEqual(
            deploy["permissions"], {"contents": "read", "id-token": "write"}
        )
        self.assertEqual(
            set(deploy["env"]),
            {
                "ALCHEMY_PASSWORD",
                "CLOUDFLARE_ACCOUNT_ID",
                "CLOUDFLARE_API_TOKEN",
                "INFISICAL_IDENTITY_ID",
            },
        )
        self.assertEqual(deploy["steps"][-1]["run"], "just deploy --yes")

    def test_workflows_hold_no_data_credentials_and_never_process_images(self):
        for path in WORKFLOWS.glob("*.y*ml"):
            text = path.read_text()
            for name in ("AWS_", "DATABASE_URL", "NEON_"):
                self.assertNotIn(name, text, path.name)
            for job in load(path).get("jobs", {}).values():
                for step in job.get("steps", []):
                    command = step.get("run", "")
                    self.assertNotIn("src-worker/worker.py", command, path.name)
                    self.assertNotIn("just worker", command, path.name)
                    self.assertNotIn("just index", command, path.name)

    def test_local_recipes_use_the_development_data_bridge(self):
        justfile = (ROOT / "Justfile").read_text()
        self.assertNotIn("docker compose", justfile)
        self.assertIn(
            'env("TEKONG_DATA_URL", "http://localhost:3000/api/internal/data")',
            justfile,
        )
        for recipe in ("worker", "index"):
            body = re.search(
                rf"^{recipe}\b.*?:\n((?:    .*\n)+)", justfile, re.MULTILINE
            )
            self.assertIsNotNone(body, recipe)
            assert body is not None
            self.assertIn(
                "TEKONG_DATA_URL={{ quote(data_url) }}", body.group(1), recipe
            )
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
