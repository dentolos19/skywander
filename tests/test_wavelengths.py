"""Fixed spectral selections and fuller, quality-masked visual coverage."""

import sys
import unittest
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import MagicMock, patch
from uuid import uuid4

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src/backend"))

from atlas import ARRAYS, fragment, revision_id
from config import PIPELINE_VERSION, WAVELENGTHS, wavelength_limits
from snapshots import build_snapshots
from worker import region_config


class WavelengthTest(unittest.TestCase):
    def test_presets_and_custom_limits(self):
        for freq in [*WAVELENGTHS, "0.800-1.050um"]:
            low, high = wavelength_limits(freq)
            self.assertTrue(0.75 <= low < high <= 5)
        for freq in [
            None,
            "0.749-1.000um",
            "1.000-5.001um",
            "1.000-1.000um",
            "2.000-1.000um",
            "0.8-1.05um",
            "../../secret",
        ]:
            with self.assertRaises((TypeError, ValueError)):
                wavelength_limits(freq)

    def test_request_keeps_one_range_for_the_whole_timeline(self):
        parameters = {
            "ra": 10,
            "dec": 20,
            "size_deg": 0.3,
            "pixel_scale_arcsec": 6.2,
            "start_date": "2026-07-01",
            "end_date": "2026-07-31",
            "freq": "0.800-1.050um",
            "collection": "spherex_dr1_qr3",
            "processing_version": PIPELINE_VERSION,
        }
        region = region_config(parameters, uuid4())
        self.assertEqual(
            region["wavelengths"],
            [{"id": parameters["freq"], "min_um": 0.8, "max_um": 1.05}],
        )
        self.assertEqual((region["end"] - region["start"]).days, 31)

        products = [
            {
                "source_id": str(day),
                "processing_version": "v1",
                "observed_at": datetime(2026, 7, day, tzinfo=UTC),
            }
            for day in (1, 2)
        ]
        rows = [
            dict(
                id=revision_id("version", p["source_id"], "v1"),
                **p,
                metadata={
                    "revision": "v1",
                    "groups": {
                        parameters["freq"]: {
                            "status": "accepted",
                            "key": "source",
                            "display_range": [0, 1],
                        }
                    },
                },
            )
            for p in products
        ]
        connection = MagicMock()
        connection.execute.side_effect = [
            MagicMock(fetchall=lambda: rows),
            [],
            MagicMock(fetchall=lambda: [{"n": 2}]),
        ]
        part = {key: np.ones((2, 2)) for key in ARRAYS}
        with (
            patch("snapshots.download_reference"),
            patch("snapshots.read_arrays", return_value=part),
            patch("snapshots.publish_snapshot") as publish,
        ):
            build_snapshots(
                connection,
                MagicMock(),
                region,
                "version",
                products,
                Path(".tmp"),
                {"snapshots": 0},
            )
        self.assertEqual(publish.call_count, 2)
        self.assertEqual([len(call.args[6]) for call in publish.call_args_list], [1, 2])
        for call in publish.call_args_list:
            self.assertEqual(
                call.args[4], {"id": parameters["freq"], "min_um": 0.8, "max_um": 1.05}
            )

    def test_wider_range_adds_pixels_without_filling_masked_holes(self):
        source = {
            "shape": (10, 10),
            "coordinates": np.indices((10, 10)),
            "inside": np.ones((10, 10), dtype=bool),
            "spectral": np.ones((10, 10), dtype=bool),
            "bad": np.zeros((10, 10), dtype=bool),
            "data": np.ones((10, 10)),
            "variance": np.ones((10, 10)),
            "widths": np.full((10, 10), 0.02),
            "waves": np.tile(np.linspace(0.8, 1.05, 10), (10, 1)),
        }
        source["bad"][0, 0] = True
        narrow = fragment(source, {"min_um": 0.9075, "max_um": 0.9125})
        wide = fragment(source, {"min_um": 0.75, "max_um": 1.09})
        self.assertGreater(wide["count"].sum(), narrow["count"].sum())
        self.assertEqual(wide["count"].sum(), 99)
        self.assertTrue(np.isnan(wide["image"][0, 0]))
