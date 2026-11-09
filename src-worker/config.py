"""Shared scientific processing version and quality threshold."""

import json
from pathlib import Path

PIPELINE_VERSION = json.loads(
    Path(__file__).with_name("processing-version.json").read_text()
)["version"]
QUALITY_LIMIT = 10.0
