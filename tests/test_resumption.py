"""Durable window reuse and bounded, stable cell identities."""

import io
import os
import sys
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import run  # noqa: F401
from astropy.io.votable import from_table, writeto
from astropy.io.votable.tree import Info
from astropy.table import Table
from atlas import atlas_version
from cells import cell_definitions, combined_coverage, run_cells
from config import load_config
from database import connect
from discover import discovery_connection, discovery_session, query_window
from fixtures import ROOT, observation
from fsspec.caching import BlockCache
from inspect_fits import fetch_fits, shared_reads
from publish import storage_client
from test_atlas import atlas_config, source_file


class ResumptionTests(unittest.TestCase):
    def test_overlapping_cutouts_share_upstream_blocks(self):
        fetch = MagicMock(side_effect=lambda start, end: b"x" * (end - start))
        remotes = []
        for _ in range(2):
            remote = MagicMock()
            remote.size = 16
            remote.details = {"ETag": "same-source"}
            remote.cache = BlockCache(8 << 20, fetch, 16, maxblocks=4)
            remote.__enter__.return_value = remote
            remotes.append(remote)

        def open_fits(remote, **_):
            remote.cache._fetch(0, 4)
            return MagicMock()

        with (
            tempfile.TemporaryDirectory(dir=ROOT / ".tmp") as temp,
            shared_reads(),
            patch("inspect_fits.s3fs.S3FileSystem") as filesystem,
            patch("inspect_fits.fits.open", side_effect=open_fits),
            patch(
                "inspect_fits.crop_fits",
                side_effect=lambda hdul, region, path, **_: path.write_bytes(b"fits"),
            ),
        ):
            filesystem.return_value.open.side_effect = remotes
            region = load_config()["atlas"]
            for index in range(2):
                fetch_fits(
                    observation(), Path(temp) / f"{index}.fits", region, atlas=True
                )
            self.assertEqual(fetch.call_count, 1)

    def test_windows_commit_only_complete_responses(self):
        atlas = load_config()["atlas"]
        wave = atlas["wavelengths"][0]
        start, end = atlas["start"], atlas["start"] + timedelta(days=1)
        table = from_table(Table({"obs_id": ["example"]}))
        table.resources[0].infos.append(Info(name="QUERY_STATUS", value="OK"))
        stream = io.BytesIO()
        writeto(table, stream)
        connection = MagicMock()
        connection.execute.return_value.fetchone.return_value = None
        with (
            discovery_session(connection),
            patch("discover.request_bytes", return_value=stream.getvalue()) as fetch,
        ):
            self.assertEqual(
                query_window(atlas, wave, start, end), [{"obs_id": "example"}]
            )
            self.assertEqual(fetch.call_count, 1)
            self.assertIn("INSERT INTO", connection.execute.call_args_list[-1].args[0])
            connection.execute.return_value.fetchone.return_value = {
                "rows": [{"obs_id": "example"}]
            }
            query_window(atlas, wave, start, end)
            self.assertEqual(fetch.call_count, 1)
            connection.execute.reset_mock()
            connection.execute.return_value.fetchone.return_value = None
            fetch.side_effect = TimeoutError("archive unavailable")
            with self.assertRaises(TimeoutError):
                query_window(atlas, wave, start, end)
            self.assertEqual(connection.execute.call_count, 1)
        self.assertIsNone(discovery_connection.get())

    def test_cells_keep_band_versions_independent(self):
        atlas = load_config()["atlas"]
        cells = list(cell_definitions(atlas))
        self.assertEqual(len(cells), 6)
        self.assertTrue(all(cell["size_deg"] <= 3 for cell in cells))
        first = atlas_version(cells[0])
        atlas["wavelengths"].append({"id": "extra", "min_um": 0.94, "max_um": 0.945})
        self.assertEqual(atlas_version(next(cell_definitions(atlas))), first)
        self.assertEqual(len({atlas_version(cell) for cell in cells}), 6)

    def test_empty_coverage_is_transparent(self):
        coverage = combined_coverage([], load_config()["atlas"])
        self.assertEqual(coverage["atlas_fraction"], 0)
        self.assertEqual(coverage["polygons"], [])


@unittest.skipUnless(os.getenv("ATLAS_INTEGRATION") == "1", "Requires local services")
class CellIntegration(unittest.TestCase):
    def test_cells_publish_reusable_immutable_layers(self):
        self.assertIn("127.0.0.1", os.environ["DATABASE_URL"])
        storage = storage_client()
        config = atlas_config()
        config["weekly"] = False
        atlas = config["atlas"]
        atlas["cells"] = [
            {"id": "adjacent", "ra": atlas["ra"] + 0.15, "dec": atlas["dec"]}
        ]
        products = [observation(0), observation(1)]
        with (
            connect(os.environ["DATABASE_URL"]) as connection,
            tempfile.TemporaryDirectory(dir=ROOT / ".tmp") as temp,
        ):
            for table in (
                "atlas_sources",
                "atlas_snapshots",
                "atlas_mosaics",
                "atlas_comparisons",
                "atlas_bookmarks",
                "atlas_refreshes",
            ):
                connection.execute(
                    f"CREATE TEMP TABLE {table} (LIKE public.{table} INCLUDING ALL)"
                )

            def fetch(product, path, region, **kwargs):
                source_file(path, region, product["observed_at"])

            with (
                patch("atlas_run.discover", return_value=products),
                patch("atlas_run.fetch_fits", side_effect=fetch),
            ):
                directory = Path(temp)
                first = run_cells(
                    config, connection, storage, directory, directory / "cache"
                )
                self.assertEqual(first["failed"], 0)
                aggregate = connection.execute(
                    "SELECT metadata FROM atlas_snapshots WHERE metadata ? 'cell_snapshots' ORDER BY cutoff_at DESC LIMIT 1"
                ).fetchone()["metadata"]
                self.assertEqual(len(aggregate["cell_snapshots"]), 2)
                self.assertGreater(aggregate["coverage"]["atlas_fraction"], 0)
                before = connection.execute(
                    "SELECT count(*) AS n FROM atlas_snapshots"
                ).fetchone()["n"]
                second = run_cells(
                    config, connection, storage, directory, directory / "cache"
                )
                self.assertEqual(second["snapshots"], 0)
                self.assertEqual(
                    connection.execute(
                        "SELECT count(*) AS n FROM atlas_snapshots"
                    ).fetchone()["n"],
                    before,
                )
