"""Scientific and publication checks for the additive weekly atlas."""

import copy
import os
import sys
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

import truststore

truststore.inject_into_ssl()
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import numpy as np
from align import Rejected, align_image, make_output_wcs
from astropy import units as u
from astropy.io import fits
from astropy_healpix import HEALPix
from atlas import (
    atlas_version,
    compare,
    fragment,
    mosaic,
    prepare_source,
    revision_id,
    week_start,
)
from atlas_run import run_atlas
from botocore.exceptions import ClientError
from config import load_config
from database import connect
from fixtures import ROOT, configuration, make_fits, observation
from hips import export_hips, nested_pixels, tile_coordinates
from PIL import Image
from publish import download_reference, storage_client, upload_file
from scipy.ndimage import shift


def atlas_config():
    config = configuration()
    config["weekly"] = True
    region = copy.deepcopy(config["regions"][0])
    region["start"] = datetime(2026, 7, 20, tzinfo=UTC)
    region["end"] = datetime(2026, 8, 17, tzinfo=UTC)
    region["id"] = "synthetic-atlas"
    config["atlas"] = region
    return config


def source_file(path, region, observed_at):
    make_fits(path, region, observed_at=observed_at)
    with fits.open(path, memmap=False) as hdul:
        output = fits.HDUList([h.copy() for h in hdul])
        output.append(
            fits.ImageHDU(
                np.ones(hdul["IMAGE"].data.shape, dtype=np.float32),
                header=fits.Header({"BUNIT": "MJy2 / sr2"}),
                name="VARIANCE",
            )
        )
    output.writeto(path, overwrite=True)


class AtlasTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=ROOT / ".tmp")
        self.directory = Path(self.temp.name)
        self.config = atlas_config()
        self.atlas = self.config["atlas"]
        self.wave = self.atlas["wavelengths"][0]
        path = self.directory / "synthetic.fits"
        source_file(path, self.atlas, observation()["observed_at"])
        self.source = prepare_source(path, self.atlas)
        self.part = fragment(self.source, self.wave)

    def tearDown(self):
        self.temp.cleanup()

    def test_week_boundaries(self):
        monday = datetime(2026, 7, 20, tzinfo=UTC)
        self.assertEqual(week_start(monday + timedelta(days=6, seconds=86399)), monday)
        self.assertEqual(
            week_start(monday + timedelta(days=7)), monday + timedelta(days=7)
        )
        self.assertNotEqual(
            revision_id("a", "upstream", "v1"), revision_id("a", "upstream", "v2")
        )
        config = load_config()
        self.assertEqual(config["atlas"]["size_deg"], 3)
        self.assertEqual(len(config["atlas"]["wavelengths"]), 2)

    def test_native_wavelength_and_quality(self):
        self.assertGreater(np.isfinite(self.part["image"]).mean(), 0.9)
        source = copy.deepcopy(self.source)
        source["waves"][:] = 0.94
        source["waves"][:, :20] = 0.91
        selected = fragment(source, self.wave)
        self.assertLess(np.isfinite(selected["image"]).mean(), 0.5)
        source["bad"][:, :20] = True
        with self.assertRaises(Rejected):
            fragment(source, self.wave)
        source = copy.deepcopy(self.source)
        source["bad"][source["inside"]] = False
        source["bad"][45, 45] = True
        masked = fragment(source, self.wave)
        self.assertLess(masked["count"].sum(), self.part["count"].sum())

    def test_weighting_and_shared_mask(self):
        a, b = copy.deepcopy(self.part), copy.deepcopy(self.part)
        b["image"] += 10
        b["weight"] *= 3
        result = mosaic([a, b])
        np.testing.assert_allclose(result["image"], a["image"] + 7.5, atol=1e-5)
        shared, measured = compare(a, b)
        self.assertTrue(shared.all())
        self.assertEqual(measured["accepted"][0]["pixels"], 0)
        b["image"][:10] = np.nan
        with self.assertRaises(Rejected):
            compare(a, b)

    def test_registration_threshold(self):
        a = self.part
        b = copy.deepcopy(a)
        b["image"] = shift(a["image"], (0.25, 0), mode="nearest")
        shared, registration = compare(a, b)
        self.assertTrue(shared.any())
        self.assertLessEqual(registration["accepted"][0]["pixels"], 0.5)
        b["image"] = shift(a["image"], (1.2, 0), mode="nearest")
        with self.assertRaises(Rejected):
            compare(a, b)

        b["image"][:] = 1
        with self.assertRaises(Rejected):
            compare(a, b)

    def test_reprojection_matches_astropy_for_rotated_grid(self):
        path = self.directory / "rotated.fits"
        source_file(path, self.atlas, observation()["observed_at"])
        with fits.open(path, mode="update") as hdul:
            theta = np.deg2rad(30)
            hdul["IMAGE"].header["PC1_1"] = np.cos(theta)
            hdul["IMAGE"].header["PC1_2"] = -np.sin(theta)
            hdul["IMAGE"].header["PC2_1"] = np.sin(theta)
            hdul["IMAGE"].header["PC2_2"] = np.cos(theta)
        source = prepare_source(path, self.atlas)
        result = fragment(source, self.wave)
        expected = align_image(
            np.where(source["inside"], source["data"], np.nan),
            source["wcs"],
            source["target"],
            source["shape"],
        )
        np.testing.assert_allclose(result["image"], expected, atol=1e-5)

    def test_synthetic_stars_across_tiles_wrap_and_poles(self):
        for ra, dec, size in ((0, 0, 0.3), (45, 89.8, 0.3)):
            region = {**self.atlas, "ra": ra, "dec": dec, "size_deg": size}
            wcs, shape = make_output_wcs(region)
            y, x = np.indices(shape)
            stars = [
                (shape[1] // 3, shape[0] // 3),
                (shape[1] * 2 // 3, shape[0] * 2 // 3),
            ]
            scene = sum(
                100 * np.exp(-((x - sx) ** 2 + (y - sy) ** 2) / 8) for sx, sy in stars
            ).astype(np.float32)
            root = self.directory / f"stars-{dec}"
            _, tiles = export_hips(
                scene,
                scene,
                np.ones(shape, dtype=bool),
                wcs,
                [0, 100],
                root,
                "synthetic-stars",
            )
            for sx, sy in stars:
                lon, lat = wcs.all_pix2world(sx, sy, 0)
                fine = HEALPix(nside=64 * 512, order="nested")
                fine_pixel = int(fine.lonlat_to_healpix(lon * u.deg, lat * u.deg))
                tile, nested = divmod(fine_pixel, 512**2)
                px = sum(((nested >> (2 * bit + 1)) & 1) << bit for bit in range(9))
                py = sum(((nested >> (2 * bit)) & 1) << bit for bit in range(9))
                self.assertIn(tile, tiles["6"])
                png = np.asarray(
                    Image.open(
                        root / f"a/Norder6/Dir{tile // 10000 * 10000}/Npix{tile}.png"
                    )
                )
                self.assertGreater(png[py, px, 0], 200)
                self.assertEqual(png[py, px, 3], 255)
            for order in (3, 4, 5):
                self.assertEqual(
                    set(tiles[str(order)]),
                    {pixel // 4 for pixel in tiles[str(order + 1)]},
                )

    def test_hips_nested_orientation_wrap_and_poles(self):
        np.testing.assert_array_equal(nested_pixels(2), [[0, 2], [1, 3]])
        wcs, shape = make_output_wcs(self.atlas)
        mask = np.ones(shape, dtype=bool)
        paths, index = export_hips(
            self.part["image"],
            self.part["image"] + 1,
            mask,
            wcs,
            [10, 100],
            self.directory / "hips",
            "synthetic",
        )
        self.assertTrue(index["6"])
        self.assertNotEqual(
            (self.directory / "hips/a/properties").read_text(),
            (self.directory / "hips/b/properties").read_text(),
        )
        for path in paths["a"]:
            if not path.name.startswith("Npix"):
                continue
            alpha = np.asarray(Image.open(path))[:, :, 3]
            other = (
                self.directory / "hips/b" / path.relative_to(self.directory / "hips/a")
            )
            np.testing.assert_array_equal(alpha, np.asarray(Image.open(other))[:, :, 3])
        for ra, dec in ((359.999, 0), (0.001, 0), (270, 89.999), (30, -89.999)):
            hp = HEALPix(nside=64, order="nested")
            pixel = int(hp.lonlat_to_healpix(ra * u.deg, dec * u.deg))
            lon, lat = tile_coordinates(6, pixel)
            fine = HEALPix(nside=64 * 512, order="nested")
            indices = fine.lonlat_to_healpix(lon, lat)
            np.testing.assert_array_equal(indices // 512**2, pixel)


@unittest.skipUnless(
    os.getenv("ATLAS_INTEGRATION") == "1", "Requires local Postgres and S3Mock"
)
class AtlasIntegration(unittest.TestCase):
    def test_publication_failure_late_revision_and_idempotency(self):
        with (
            connect(os.environ["DATABASE_URL"]) as connection,
            tempfile.TemporaryDirectory(dir=ROOT / ".tmp") as temp,
        ):
            directory = Path(temp)
            config = atlas_config()
            config["atlas"]["wavelengths"].append(
                {"id": "0.931um", "min_um": 0.9285, "max_um": 0.9335}
            )
            products = [observation(0), observation(1), observation(7)]
            if not os.environ["DATABASE_URL"].startswith(
                "postgres://tekong:tekong@127.0.0.1:"
            ) and not os.environ["DATABASE_URL"].startswith(
                "postgresql://tekong:tekong@127.0.0.1:"
            ):
                self.fail("Atlas integration fixtures require the local database")
            storage = storage_client()
            if not storage.meta.endpoint_url.startswith(
                ("http://127.0.0.1:", "http://localhost:")
            ):
                self.fail("Atlas integration fixtures require local S3Mock")
            key = f"{atlas_version(config['atlas'])}/{directory.name}/legacy.fits"
            path = directory / "reference.fits"
            try:
                storage.put_object(Bucket="main", Key=key, Body=b"legacy")
                with self.assertRaises(ClientError) as missing:
                    download_reference(storage, key, path)
                self.assertEqual(
                    missing.exception.response["ResponseMetadata"]["HTTPStatusCode"],
                    404,
                )
                path.write_bytes(b"dedicated")
                upload_file(storage, path, key)
                download_reference(storage, key, path)
                self.assertEqual(path.read_bytes(), b"dedicated")
                self.assertEqual(
                    storage.head_object(Bucket="main", Key=key)["ContentLength"],
                    len(b"legacy"),
                )
            finally:
                for bucket in ("atlas", "main"):
                    storage.delete_object(Bucket=bucket, Key=key)
            for table in (
                "atlas_sources",
                "atlas_mosaics",
                "atlas_comparisons",
                "atlas_bookmarks",
                "atlas_snapshots",
                "atlas_refreshes",
            ):
                connection.execute(
                    f"CREATE TEMP TABLE {table} (LIKE public.{table} INCLUDING ALL)"
                )

            def fetch(product, path, region, **kwargs):
                source_file(path, region, product["observed_at"])

            with (
                patch("atlas_run.discover", return_value=products),
                patch("atlas_run.fetch_fits", side_effect=fetch) as reads,
            ):
                config["max_products"] = 1
                deferred = run_atlas(
                    config, connection, storage, directory, directory / "cache"
                )
                self.assertEqual(deferred["published"], 0)
                self.assertEqual(deferred["deferred"], 2)
                self.assertEqual(deferred["discovered"], 3)
                self.assertEqual(deferred["mosaics"], 0)
                self.assertEqual(deferred["weeks_complete"], 0)
                self.assertEqual(deferred["weeks_pending"], 2)
                self.assertEqual(deferred["comparisons_ready"], 0)
                self.assertEqual(reads.call_count, 1)
                partial = run_atlas(
                    config, connection, storage, directory, directory / "cache"
                )
                self.assertEqual(partial["mosaics"], 1)
                self.assertEqual(partial["weeks_complete"], 1)
                self.assertEqual(partial["weeks_pending"], 1)
                self.assertEqual(partial["comparisons_ready"], 0)
                config["max_products"] = 100
                first = run_atlas(
                    config, connection, storage, directory, directory / "cache"
                )
                self.assertEqual(first["published"], 1)
                self.assertEqual(first["weeks_complete"], 2)
                self.assertEqual(first["weeks_pending"], 0)
                self.assertEqual(first["comparisons_ready"], 1)
                self.assertEqual(reads.call_count, 3)
                row = connection.execute("SELECT * FROM atlas_comparisons").fetchone()
                prefix = f"{atlas_version(config['atlas'])}/"
                self.assertEqual(
                    row["object_prefix"], f"{prefix}comparisons/{row['id']}"
                )
                for item in connection.execute("SELECT object_key FROM atlas_mosaics"):
                    self.assertTrue(item["object_key"].startswith(f"{prefix}weeks/"))
                for relative in row["metadata"]["assets"]:
                    storage.head_object(
                        Bucket="atlas", Key=f"{row['object_prefix']}/{relative}"
                    )
                for source in connection.execute("SELECT metadata FROM atlas_sources"):
                    self.assertTrue(
                        source["metadata"]["source_key"].startswith(f"{prefix}sources/")
                    )
                    for group in source["metadata"]["groups"].values():
                        if group["status"] == "accepted":
                            self.assertTrue(
                                group["key"].startswith(f"{prefix}sources/")
                            )
                    storage.head_object(
                        Bucket="atlas", Key=source["metadata"]["source_key"]
                    )
                    self.assertIsInstance(
                        source["metadata"]["fits_headers"]["IMAGE"], list
                    )
                second = run_atlas(
                    config, connection, storage, directory, directory / "cache"
                )
                self.assertEqual(second["skipped"], 3)
                self.assertEqual(second["published"], 0)
                self.assertEqual(second["comparisons_ready"], 1)
                late = observation(7, version=28)
                with (
                    patch("atlas_run.discover", return_value=[*products, late]),
                    patch(
                        "atlas_run.upload_file",
                        side_effect=RuntimeError("Storage interrupted"),
                    ),
                ):
                    failure = run_atlas(
                        config, connection, storage, directory, directory / "cache"
                    )
                self.assertEqual(failure["failed"], 1)
                self.assertEqual(
                    connection.execute(
                        "SELECT count(*) AS n FROM atlas_comparisons"
                    ).fetchone()["n"],
                    1,
                )
                with patch("atlas_run.discover", return_value=[*products, late]):
                    updated = run_atlas(
                        config, connection, storage, directory, directory / "cache"
                    )
                self.assertEqual(updated["published"], 1)
                self.assertEqual(
                    connection.execute(
                        "SELECT count(*) AS n FROM atlas_comparisons"
                    ).fetchone()["n"],
                    2,
                )
                scales = [
                    r["metadata"]["brightness_scale"]
                    for r in connection.execute(
                        "SELECT metadata FROM atlas_comparisons"
                    )
                ]
                self.assertEqual(scales[0], scales[1])
                connection.execute(
                    "CREATE FUNCTION pg_temp.fail_publication() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Simulated database failure'; END $$"
                )
                connection.execute(
                    "CREATE TRIGGER fail_comparison BEFORE INSERT ON atlas_comparisons FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_publication()"
                )
                newest = observation(7, version=29)
                with patch(
                    "atlas_run.discover", return_value=[*products, late, newest]
                ):
                    failure = run_atlas(
                        config, connection, storage, directory, directory / "cache"
                    )
                    self.assertEqual(failure["failed"], 1)
                    self.assertEqual(
                        connection.execute(
                            "SELECT count(*) AS n FROM atlas_comparisons"
                        ).fetchone()["n"],
                        2,
                    )
                    connection.execute(
                        "DROP TRIGGER fail_comparison ON atlas_comparisons"
                    )
                    recovered = run_atlas(
                        config, connection, storage, directory, directory / "cache"
                    )
                    self.assertEqual(recovered["published"], 1)
                rejected = observation(7, version=30)

                def bad_fetch(product, path, region, **kwargs):
                    source_file(path, region, product["observed_at"])
                    with fits.open(path, mode="update") as hdul:
                        hdul["FLAGS"].data[:] = 1

                with (
                    patch(
                        "atlas_run.discover",
                        return_value=[*products, late, newest, rejected],
                    ),
                    patch("atlas_run.fetch_fits", side_effect=bad_fetch),
                ):
                    result = run_atlas(
                        config, connection, storage, directory, directory / "cache"
                    )
                    self.assertEqual(result["rejected"], 1)
                    self.assertEqual(result["published"], 1)
                self.assertEqual(
                    connection.execute(
                        "SELECT count(*) AS n FROM atlas_comparisons"
                    ).fetchone()["n"],
                    4,
                )
            prefix = f"{atlas_version(config['atlas'])}/"
            for page in storage.get_paginator("list_objects_v2").paginate(
                Bucket="atlas", Prefix=prefix
            ):
                for item in page.get("Contents", []):
                    storage.delete_object(Bucket="atlas", Key=item["Key"])
