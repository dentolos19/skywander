"""Private asset paths require a region and valid version."""

import unittest

import test_atlas
from publish import asset_prefix


class RegionStorageTest(unittest.TestCase):
    def test_region_prefix_is_required(self):
        region = "18a0128b-913f-4742-85dd-5dd8dc282256"
        version = "a" * 24
        self.assertTrue(
            asset_prefix(test_atlas.atlas_config()["atlas"], version).startswith(
                "regions/"
            )
        )
        prefix = asset_prefix({"region_id": region}, version)
        self.assertEqual(prefix, f"regions/{region}/{version}")
        for atlas, invalid in (
            ({}, version),
            ({"region_id": "../other"}, version),
            ({"region_id": region}, "../other"),
        ):
            with self.assertRaises(ValueError):
                asset_prefix(atlas, invalid)
