"""Newest-valid-pixel composition and atomic daily snapshot publication."""

import copy
import os
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path
from unittest.mock import MagicMock, patch
from uuid import uuid4

import numpy as np
import test_atlas
from astropy.io import fits
from atlas import write_arrays
from atlas_run import assess
from database import connect
from fixtures import ROOT, observation
from psycopg.errors import RaiseException
from publish import asset_prefix, download_reference, storage_client
from snapshots import build_snapshots, update_latest

atlas_config = test_atlas.atlas_config
source_file = test_atlas.source_file


class SnapshotTest(unittest.TestCase):
    part: dict
    source: dict
    directory: Path
    setUp = test_atlas.AtlasTest.setUp
    tearDown = test_atlas.AtlasTest.tearDown

    def test_every_date_uses_the_full_inventory_display_range(self):
        atlas = atlas_config()["atlas"]
        rows = [
            {
                "id": str(uuid4()),
                "source_id": str(i),
                "observed_at": atlas["start"] + timedelta(days=i),
                "metadata": {
                    "revision": [1],
                    "groups": {
                        atlas["wavelengths"][0]["id"]: {
                            "status": "accepted",
                            "key": str(i),
                            "display_range": bounds,
                        }
                    },
                },
            }
            for i, bounds in enumerate(([0, 10], [100, 200]))
        ]
        connection = MagicMock()
        connection.execute.side_effect = [
            MagicMock(fetchall=lambda: rows),
            MagicMock(fetchall=list),
            MagicMock(fetchall=lambda: [{"n": 2}]),
        ]
        counts = {"snapshots": 0}
        with (
            patch("snapshots.download_reference"),
            patch(
                "snapshots.read_arrays",
                side_effect=[copy.deepcopy(self.part), copy.deepcopy(self.part)],
            ),
            patch("snapshots.publish_snapshot") as publish,
        ):
            build_snapshots(
                connection, None, atlas, "version", [], self.directory, counts
            )
        self.assertEqual(publish.call_count, 2)
        self.assertTrue(
            all(call.args[-1] == [0, 200] for call in publish.call_args_list)
        )

    def test_build_snapshots_reuses_local_fragments_without_s3_download(self):
        from atlas_run import local_fragment_path

        atlas = atlas_config()["atlas"]
        wave_id = atlas["wavelengths"][0]["id"]
        row_id = str(uuid4())
        local = local_fragment_path(self.directory, row_id, wave_id)
        local.parent.mkdir(parents=True, exist_ok=True)
        write_arrays(local, self.part, self.source["target"])
        rows = [
            {
                "id": row_id,
                "source_id": "0",
                "observed_at": atlas["start"],
                "metadata": {
                    "revision": [1],
                    "groups": {
                        wave_id: {
                            "status": "accepted",
                            "key": "remote/fragment.fits",
                            "display_range": [0, 10],
                        }
                    },
                },
            }
        ]
        connection = MagicMock()
        connection.execute.side_effect = [
            MagicMock(fetchall=lambda: rows),
            MagicMock(fetchall=list),
            MagicMock(fetchall=lambda: [{"n": 1}]),
        ]
        counts = {"snapshots": 0}
        with (
            patch("snapshots.download_reference") as download,
            patch("snapshots.publish_snapshot") as publish,
        ):
            build_snapshots(
                connection, None, atlas, "version", [], self.directory, counts
            )
        download.assert_not_called()
        publish.assert_called_once()

    def test_latest_valid_pixels_preserve_holes_and_exact_times(self):
        old = copy.deepcopy(self.part)
        old["image"][:] = 10
        old["weight"][0, 0] = 0
        old["image"][0, 0] = np.nan
        result = update_latest(None, old, 100)
        new = copy.deepcopy(self.part)
        new["image"][:] = 20
        new["weight"][1, 1] = 0
        new["image"][1, 1] = np.nan
        result = update_latest(result, new, 200)
        self.assertEqual(result["image"][0, 0], 20)
        self.assertEqual(result["observed_at"][0, 0], 200)
        self.assertEqual(result["image"][1, 1], 10)
        self.assertEqual(result["observed_at"][1, 1], 100)
        previous = copy.deepcopy(result)
        update_latest(result, self.part, 50)
        np.testing.assert_array_equal(result["image"], previous["image"])
        path = self.directory / "snapshot.fits"
        write_arrays(path, result, self.source["target"])
        with fits.open(path) as hdul:
            np.testing.assert_array_equal(
                hdul["OBSERVED_AT"].data, result["observed_at"]
            )
            self.assertEqual(hdul["OBSERVED_AT"].header["TIMESYS"], "UTC")


@unittest.skipUnless(
    os.getenv("ATLAS_INTEGRATION") == "1", "Requires local Postgres and S3Mock"
)
class SnapshotIntegration(unittest.TestCase):
    def test_complete_days_late_revisions_idempotency_and_failures(self):
        self.assertIn("127.0.0.1:", os.environ["DATABASE_URL"])
        storage = storage_client()
        self.assertTrue(storage.meta.endpoint_url.startswith("http://127.0.0.1:"))
        with (
            connect(os.environ["DATABASE_URL"]) as connection,
            tempfile.TemporaryDirectory(dir=ROOT / ".tmp") as temp,
        ):
            directory = Path(temp)
            atlas = atlas_config()["atlas"]
            version = uuid4().hex[:24]
            for table in ("atlas_sources", "atlas_snapshots"):
                connection.execute(
                    f"CREATE TEMP TABLE {table} (LIKE public.{table} INCLUDING ALL)"
                )
            products = [observation(0), observation(1)]
            counts = {
                "cache_hits": 0,
                "cache_misses": 0,
                "assessed": 0,
                "rejected": 0,
                "snapshots": 0,
            }

            def fetch(product, path, region, **kwargs):
                source_file(path, region, product["observed_at"])

            with patch("atlas_run.fetch_fits", side_effect=fetch):
                assess(
                    connection,
                    storage,
                    atlas,
                    version,
                    products[0],
                    directory,
                    directory / "cache",
                    counts,
                )
                # A second unassessed product on the first day must prevent partial publication.
                same_day = copy.deepcopy(products[1])
                same_day["observed_at"] = products[0]["observed_at"] + timedelta(
                    hours=1
                )
                build_snapshots(
                    connection,
                    storage,
                    atlas,
                    version,
                    [products[0], same_day],
                    directory,
                    counts,
                )
                self.assertEqual(counts["snapshots"], 0)
                build_snapshots(
                    connection, storage, atlas, version, products, directory, counts
                )
                self.assertEqual(counts["snapshots"], 1)
                first = connection.execute(
                    "SELECT object_prefix FROM atlas_snapshots"
                ).fetchone()
                assess(
                    connection,
                    storage,
                    atlas,
                    version,
                    products[1],
                    directory,
                    directory / "cache",
                    counts,
                )
                with patch(
                    "snapshots.download_reference", wraps=download_reference
                ) as downloads:
                    build_snapshots(
                        connection, storage, atlas, version, products, directory, counts
                    )
                downloads.assert_any_call(
                    storage,
                    f"{first['object_prefix']}/aligned.fits",
                    directory / "previous-snapshot.fits",
                )
                self.assertEqual(counts["snapshots"], 2)
                build_snapshots(
                    connection, storage, atlas, version, products, directory, counts
                )
                self.assertEqual(counts["snapshots"], 2)
                rows = connection.execute(
                    "SELECT * FROM atlas_snapshots ORDER BY cutoff_at"
                ).fetchall()
                self.assertEqual(
                    [row["metadata"]["input_count"] for row in rows], [1, 2]
                )
                self.assertEqual(
                    rows[0]["metadata"]["brightness_scale"],
                    rows[1]["metadata"]["brightness_scale"],
                )
                for row in rows:
                    self.assertEqual(
                        row["object_prefix"],
                        f"{asset_prefix(atlas, version)}/snapshots/{row['id']}",
                    )
                    for asset in row["metadata"]["assets"]:
                        storage.head_object(
                            Bucket="main",
                            Key=row["metadata"]
                            .get("asset_keys", {})
                            .get(asset, f"{row['object_prefix']}/{asset}"),
                        )
                late = observation(0, version=28)
                assess(
                    connection,
                    storage,
                    atlas,
                    version,
                    late,
                    directory,
                    directory / "cache",
                    counts,
                )
                with (
                    patch(
                        "snapshots.upload_file",
                        side_effect=RuntimeError("Interrupted upload"),
                    ),
                    self.assertRaises(RuntimeError),
                ):
                    build_snapshots(
                        connection,
                        storage,
                        atlas,
                        version,
                        [*products, late],
                        directory,
                        counts,
                    )
                self.assertEqual(
                    connection.execute(
                        "SELECT count(*) AS n FROM atlas_snapshots"
                    ).fetchone()["n"],
                    2,
                )
                connection.execute(
                    "CREATE FUNCTION pg_temp.fail_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Simulated database failure'; END $$"
                )
                connection.execute(
                    "CREATE TRIGGER fail_snapshot BEFORE INSERT ON atlas_snapshots FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_snapshot()"
                )
                with self.assertRaises(RaiseException):
                    build_snapshots(
                        connection,
                        storage,
                        atlas,
                        version,
                        [*products, late],
                        directory,
                        counts,
                    )
                self.assertEqual(
                    connection.execute(
                        "SELECT count(*) AS n FROM atlas_snapshots"
                    ).fetchone()["n"],
                    2,
                )
                connection.execute("DROP TRIGGER fail_snapshot ON atlas_snapshots")
                build_snapshots(
                    connection,
                    storage,
                    atlas,
                    version,
                    [*products, late],
                    directory,
                    counts,
                )
                self.assertEqual(
                    connection.execute(
                        "SELECT count(*) AS n FROM atlas_snapshots"
                    ).fetchone()["n"],
                    4,
                )
                self.assertEqual(
                    len(
                        {
                            row["cutoff_at"]
                            for row in connection.execute(
                                "SELECT cutoff_at FROM atlas_snapshots"
                            )
                        }
                    ),
                    2,
                )
            prefix = f"{asset_prefix(atlas, version)}/"
            for page in storage.get_paginator("list_objects_v2").paginate(
                Bucket="main", Prefix=prefix
            ):
                for item in page.get("Contents", []):
                    storage.delete_object(Bucket="main", Key=item["Key"])
