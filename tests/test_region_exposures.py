"""Exposure playback remains available even without moving-source candidates."""

import io
import sys
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src-worker"))
from detect_candidates import detect_region
from region_budget import LeaseLost

REGION = "00000000-0000-4000-8000-000000000001"
VERSION = "a" * 24
START = datetime(2026, 8, 1, tzinfo=UTC)


class RegionExposuresTests(unittest.TestCase):
    def run_region(
        self, count, *, upload_error=None, detector_error=None, third_error=None
    ):
        atlas = {
            "id": "region",
            "region_id": REGION,
            "request_id": "request",
            "start": START,
            "end": START + timedelta(days=2),
        }
        frames = [
            SimpleNamespace(
                id=str(i),
                observed_at=START + timedelta(hours=i),
                image=np.array([[float(i), np.nan], [float(i + 1), float(i + 2)]]),
                wavelength_range_um=(1.0 + i * 0.1, 1.1 + i * 0.1),
                wavelength=None,
                bandwidth=None,
            )
            for i in range(count)
        ]
        products = [
            {
                "source_id": frame.id,
                "processing_version": "v1",
                "revision": [1],
                "observed_at": frame.observed_at,
            }
            for frame in frames
        ]
        checkpoints, uploads = [], []

        def upload(_storage, path, key):
            if upload_error:
                raise upload_error
            uploads.append((Image.open(io.BytesIO(path.read_bytes())).copy(), key))

        def prepare(product, *_):
            if third_error and int(product["source_id"]) == 2:
                raise third_error
            return frames[int(product["source_id"])]

        def extract(_):
            if not upload_error:
                self.assertTrue(uploads, "Exposure checkpoint must precede extraction")
            if detector_error:
                raise detector_error
            return SimpleNamespace(detections=[], fwhm_pixels=1)

        outcome = {
            "candidates": [],
            "linked": SimpleNamespace(used_fallback=False),
            "context": None,
            "summary": {},
        }
        with (
            tempfile.TemporaryDirectory() as directory,
            patch("detect_candidates.prepare_frame", side_effect=prepare),
            patch(
                "detect_candidates.detect_frame",
                side_effect=extract,
            ),
            patch("detect_candidates.detect", return_value=outcome),
            patch(
                "detect_candidates.known_object_lookup",
                return_value={"completed": 0, "status": "not_needed"},
            ),
            patch("candidate_cutouts.write_cutouts"),
            patch("region_exposures.upload_file", side_effect=upload),
        ):
            result = detect_region(
                atlas,
                VERSION,
                products,
                Path(directory),
                storage=object(),
                checkpoint=lambda item: checkpoints.append(item),
            )
        return result, uploads, checkpoints

    def test_two_frames_produce_playback_without_candidate_detection(self):
        result, uploads, checkpoints = self.run_region(2)
        self.assertEqual(result["run"]["summary"]["reason"], "too_few_frames")
        sequence = result["run"]["summary"]["exposures"]
        self.assertEqual(len(sequence["frames"]), 2)
        self.assertEqual((sequence["width"], sequence["height"]), (2, 2))
        self.assertEqual(sequence["frames"][0]["coverage"], 0.75)
        self.assertEqual(
            [x["t"] for x in sequence["frames"]],
            sorted(x["t"] for x in sequence["frames"]),
        )
        image, key = uploads[0]
        self.assertEqual(image.size, (4, 2))
        self.assertEqual(
            key, f"regions/{REGION}/{VERSION}/exposures/{result['run']['id']}-2.png"
        )
        self.assertEqual(image.getpixel((1, 1))[3], 0)
        self.assertTrue(checkpoints)

    def test_no_candidates_and_failed_extraction_preserve_exposures(self):
        result, _, _ = self.run_region(3)
        self.assertEqual(result["run"]["status"], "complete")
        self.assertEqual(result["candidates"], [])
        self.assertTrue(result["run"]["summary"]["exposures"]["available"])
        failed, _, _ = self.run_region(3, detector_error=ValueError("bad extraction"))
        self.assertEqual(failed["run"]["status"], "failed")
        self.assertTrue(failed["run"]["summary"]["exposures"]["available"])

    def test_optional_upload_failure_does_not_fail_candidate_search(self):
        result, _, _ = self.run_region(3, upload_error=OSError("offline"))
        self.assertEqual(result["run"]["status"], "complete")
        self.assertNotIn("exposures", result["run"]["summary"])
        with self.assertRaises(LeaseLost):
            self.run_region(2, upload_error=LeaseLost("revoked"))

    def test_early_frames_survive_later_processing_limit(self):
        from region_budget import WorkLimit

        result, uploads, checkpoints = self.run_region(
            4, third_error=WorkLimit("input_bytes")
        )
        self.assertEqual(result["run"]["status"], "skipped")
        self.assertEqual(result["run"]["summary"]["reason"], "input_bytes_limit")
        self.assertEqual(result["run"]["summary"]["exposures"]["frames_total"], 2)
        self.assertEqual(len(uploads), 1)
        self.assertTrue(checkpoints)


if __name__ == "__main__":
    unittest.main()
