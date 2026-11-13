"""Region storage prefixes and path-only migration preserve scientific metadata."""

import copy
import io
import unittest
from unittest.mock import Mock

import test_atlas
from botocore.exceptions import ClientError
from botocore.response import StreamingBody
from migrate_storage import copy_verified, metadata_keys
from publish import asset_prefix


class RegionStorageTest(unittest.TestCase):
    def test_copy_verifies_contents_and_never_overwrites_a_different_copy(self):
        def response(data):
            return {"Body": StreamingBody(io.BytesIO(data), len(data))}

        storage = Mock()
        missing = ClientError(
            {"ResponseMetadata": {"HTTPStatusCode": 404}}, "GetObject"
        )
        storage.get_object.side_effect = [response(b"fits"), missing, response(b"fits")]
        copied = []
        storage.put_object.side_effect = lambda **kwargs: copied.append(
            kwargs["Body"].read()
        )
        copy_verified(storage, "old", "new")
        self.assertEqual(copied, [b"fits"])
        storage.reset_mock()
        storage.get_object.side_effect = [response(b"fits"), response(b"different")]
        with self.assertRaisesRegex(ValueError, "Copied object differs"):
            copy_verified(storage, "old", "new")
        storage.put_object.assert_not_called()

    def test_prefix_and_metadata_migration_are_stable(self):
        region = "18a0128b-913f-4742-85dd-5dd8dc282256"
        version = "a" * 24
        self.assertTrue(
            asset_prefix(test_atlas.atlas_config()["atlas"], version).startswith(
                "regions/"
            )
        )
        prefix = asset_prefix({"region_id": region}, version)
        self.assertEqual(prefix, f"regions/{region}/{version}")
        metadata = {
            "source_key": f"{version}/sources/id/source.fits",
            "groups": {
                "0.910um": {"key": f"{version}/sources/id/0.910um/fragment.fits"}
            },
            "asset_keys": {"a/tile.png": f"{version}/tiles/hash.png"},
            "source_metadata": {"original": f"{version}/unchanged"},
        }
        original = copy.deepcopy(metadata)
        migrated = metadata_keys(metadata, version, prefix)
        self.assertEqual(metadata, original)
        self.assertEqual(migrated["source_key"], f"{prefix}/sources/id/source.fits")
        self.assertEqual(
            migrated["groups"]["0.910um"]["key"],
            f"{prefix}/sources/id/0.910um/fragment.fits",
        )
        self.assertEqual(
            migrated["asset_keys"]["a/tile.png"], f"{prefix}/tiles/hash.png"
        )
        self.assertEqual(migrated["source_metadata"], original["source_metadata"])
        self.assertEqual(metadata_keys(migrated, version, prefix), migrated)
        for atlas, invalid in (
            ({}, version),
            ({"region_id": "../other"}, version),
            ({"region_id": region}, "../other"),
        ):
            with self.assertRaises(ValueError):
                asset_prefix(atlas, invalid)

    def test_migration_rejects_cross_region_and_cross_version_references(self):
        version = "a" * 24
        prefix = f"regions/18a0128b-913f-4742-85dd-5dd8dc282256/{version}"
        for key in (
            f"{'b' * 24}/sources/id/source.fits",
            f"regions/00000000-0000-5000-8000-000000000001/{version}/tiles/hash.png",
            f"{prefix}-other/sources/id/source.fits",
        ):
            with (
                self.subTest(key=key),
                self.assertRaisesRegex(ValueError, "owning region/version"),
            ):
                metadata_keys({"source_key": key}, version, prefix)
