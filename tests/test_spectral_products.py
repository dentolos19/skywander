"""Bounded on-demand cube and RGB products on a small synthetic FITS source."""

import io
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from astropy.io import fits
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src/backend"))
from align import make_output_wcs
from spectral_products import PIXEL_SCALE_ARCSEC, _tile_key, run_cube, run_rgb

SIDE = 16


def make_source(empty=False):
    geometry = {
        "ra": 10.0,
        "dec": 20.0,
        "size_deg": SIDE * PIXEL_SCALE_ARCSEC / 3600,
        "pixel_scale_arcsec": PIXEL_SCALE_ARCSEC,
    }
    wcs, shape = make_output_wcs(geometry)
    y, x = np.indices(shape)
    image = np.stack([i + x / 100 + y / 1000 for i in range(102)]).astype(np.float32)
    hits = np.ones_like(image, dtype=np.int32)
    flags = np.full_like(hits, 1 << 21)
    image[50:52] = np.nan
    hits[50:52] = 0
    flags[50:52] = 0
    image[85, 0, 0] = np.nan
    hits[85, 0, 0] = 0
    if empty:
        image[:] = np.nan
        hits[:] = 0
    primary = fits.PrimaryHDU()
    primary.header["TIMESYS"] = "UTC"
    primary.header["BLANKCH"] = "D3:17,D4:01"
    primary.header["DATE-BEG"] = "2025-05-05T16:48:02"
    primary.header["DATE-END"] = "2026-05-14T08:19:32"
    image_hdu = fits.ImageHDU(image, header=wcs.to_header(), name="IMAGE")
    image_hdu.header["BUNIT"] = "MJy/sr"
    center = np.linspace(0.75, 5.0, 102, dtype=np.float32)
    cols = [
        fits.Column(name="DETECTOR", format="I", array=np.arange(102) // 17 + 1),
        fits.Column(name="SUBCHAN", format="I", array=np.arange(102) % 17 + 1),
        fits.Column(name="WAVELENGTH", format="E", array=center),
        fits.Column(name="WL_MIN", format="E", array=center - 0.01),
        fits.Column(name="WL_MAX", format="E", array=center + 0.01),
        fits.Column(name="BANDWIDTH", format="E", array=np.full(102, 0.02)),
    ]
    output = io.BytesIO()
    fits.HDUList(
        [
            primary,
            image_hdu,
            fits.ImageHDU(hits, header=wcs.to_header(), name="NHITS"),
            fits.ImageHDU(flags, header=wcs.to_header(), name="FLAGS"),
            fits.BinTableHDU.from_columns(cols, name="SPECTRAL_CHANNELS"),
        ]
    ).writeto(output)
    return geometry, output.getvalue()


class FakeS3:
    def __init__(self, data):
        self.data = data
        self.etag = '"synthetic-revision"'
        self.read_bytes = 0
        self.lock = threading.Lock()

    def head_object(self, Bucket, Key):
        if Bucket != "nasa-irsa-spherex" or Key not in (_tile_key(123), _tile_key(124)):
            raise AssertionError("Unexpected public source")
        return {"ETag": self.etag, "ContentLength": len(self.data)}

    def get_object(self, Bucket, Key, Range, IfMatch):
        self.head_object(Bucket, Key)
        if IfMatch != self.etag:
            raise ValueError("ETag mismatch")
        start, end = (int(value) for value in Range.removeprefix("bytes=").split("-"))
        data = self.data[start : end + 1]
        with self.lock:
            self.read_bytes += len(data)
        return {
            "ResponseMetadata": {"HTTPStatusCode": 206},
            "ContentLength": len(data),
            "ContentRange": f"bytes {start}-{end}/{len(self.data)}",
            "Body": io.BytesIO(data),
        }


class FakeQuota:
    def __init__(self):
        self.bytes = 0
        self.stages = []

    def check(self):
        pass

    def charge(self, key, amount):
        if key != "input_bytes":
            raise AssertionError("Unexpected budget")
        self.bytes += amount

    def stage(self, state, counts, inventory=None):
        self.stages.append((state, counts.copy(), inventory))


class OneTile:
    def lonlat_to_healpix(self, longitude, latitude):
        return np.full(longitude.shape, 123)


class TwoTiles:
    def lonlat_to_healpix(self, longitude, latitude):
        columns = np.indices(longitude.shape)[1]
        return np.where(columns < longitude.shape[1] // 2, 123, 124)


class SpectralProductsTest(unittest.TestCase):
    def setUp(self):
        (Path.cwd() / ".tmp").mkdir(exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=Path.cwd() / ".tmp")
        self.directory = Path(self.temp.name)
        self.geometry, raw = make_source()
        self.s3 = FakeS3(raw)
        self.quota = FakeQuota()

    def tearDown(self):
        self.temp.cleanup()

    def build_cube(self):
        with (
            patch("spectral_products.TILE_SIDE", SIDE),
            patch("spectral_products.public_s3", return_value=self.s3),
            patch("spectral_products.HEALPix", return_value=OneTile()),
        ):
            return run_cube(self.geometry, self.quota, self.directory)

    def test_common_grid_cube_blanks_flags_progress_and_rgb(self):
        cube = self.build_cube()
        self.assertEqual((cube["width"], cube["height"]), (SIDE, SIDE))
        self.assertEqual(len(cube["channels"]), 102)
        self.assertEqual(cube["channels"][50]["unavailable_reason"], "blank")
        self.assertEqual(cube["channels"][51]["unavailable_reason"], "blank")
        self.assertIsNone(cube["channels"][50]["preview"])
        self.assertNotIn("channel-050.png", cube["assets"])
        self.assertEqual(len(cube["assets"]), 101)
        self.assertAlmostEqual(cube["channels"][85]["coverage"], 255 / 256)
        self.assertEqual(cube["wcs"]["CTYPE1"], "RA---TAN")
        self.assertEqual(self.quota.bytes, self.s3.read_bytes)
        self.assertEqual(self.quota.stages[-1][1]["channels_processed"], 100)
        self.assertEqual(self.quota.stages[-1][1]["channels_total"], 100)
        self.assertEqual(self.quota.stages[0][2]["tiles"][0]["etag"], self.s3.etag)
        with fits.open(self.directory / "cube.fits") as output:
            self.assertEqual(output["IMAGE"].data.shape, (102, SIDE, SIDE))
            self.assertTrue(np.isnan(output["IMAGE"].data[50:52]).all())
            self.assertEqual(output["NHITS"].data[85, 0, 0], 0)
            self.assertEqual(output["FLAGS"].data[0, 1, 1], 1 << 21)
            self.assertEqual(len(output["SPECTRAL_CHANNELS"].data), 102)
            self.assertIn(_tile_key(123), output["SOURCE_HEADERS"].data["JSON"][0])
        image = np.asarray(Image.open(self.directory / "channel-000.png"))
        self.assertGreater(image[0, 8, 0], image[-1, 8, 0])

        rgb = run_rgb(
            {"red": 0, "green": 34, "blue": 85}, cube, self.quota, self.directory
        )
        self.assertEqual(rgb["channels"], {"red": 0, "green": 34, "blue": 85})
        self.assertAlmostEqual(rgb["coverage"], 255 / 256)
        self.assertEqual(rgb["stretch"]["method"], "shared_sqrt_percentile_2_99_5")
        with fits.open(self.directory / "rgb.fits") as output:
            self.assertEqual(output["IMAGE"].data.shape, (3, SIDE, SIDE))
            self.assertEqual(output["VALID"].data[0, 0], 0)
            self.assertEqual(output["PRIMARY"].header["REDIDX"], 0)
            self.assertEqual(output["IMAGE"].header["BUNIT"], "MJy/sr")
            self.assertNotIn("BUNIT", output["NHITS"].header)
            self.assertNotIn("BUNIT", output["FLAGS"].header)
            self.assertNotIn("BUNIT", output["VALID"].header)
            self.assertIn(_tile_key(123), output["SOURCE_HEADERS"].data["JSON"][0])
        with self.assertRaisesRegex(ValueError, "available cube channels"):
            run_rgb(
                {"red": 50, "green": 34, "blue": 85}, cube, self.quota, self.directory
            )

    def test_changed_source_is_rejected_on_frozen_inventory_retry(self):
        self.build_cube()
        inventory = self.quota.stages[0][2]
        self.s3.etag = '"changed-revision"'
        with (
            patch("spectral_products.TILE_SIDE", SIDE),
            patch("spectral_products.public_s3", return_value=self.s3),
            patch("spectral_products.HEALPix", return_value=OneTile()),
            self.assertRaisesRegex(ValueError, "changed since"),
        ):
            run_cube(
                {**self.geometry, "_inventory": inventory}, self.quota, self.directory
            )

    def test_reprojects_both_tiles_on_one_complete_grid(self):
        with (
            patch("spectral_products.TILE_SIDE", SIDE),
            patch("spectral_products.public_s3", return_value=self.s3),
            patch("spectral_products.HEALPix", return_value=TwoTiles()),
        ):
            cube = run_cube(self.geometry, self.quota, self.directory)
        self.assertEqual(len(cube["source_tiles"]), 2)
        self.assertEqual(cube["channels"][0]["coverage"], 1)
        with fits.open(self.directory / "cube.fits") as output:
            self.assertTrue(np.isfinite(output["IMAGE"].data[0]).all())
            self.assertEqual(output["IMAGE"].data[0, 8, 7], np.float32(0.078))
            self.assertEqual(output["IMAGE"].data[0, 8, 8], np.float32(0.088))

    def test_budget_failure_never_returns_a_partial_cube(self):
        from region_budget import WorkLimit

        class FailingQuota(FakeQuota):
            def charge(self, key, amount):
                super().charge(key, amount)
                if self.bytes > 100_000:
                    raise WorkLimit("input_bytes")

        with (
            patch("spectral_products.TILE_SIDE", SIDE),
            patch("spectral_products.public_s3", return_value=self.s3),
            patch("spectral_products.HEALPix", return_value=OneTile()),
            self.assertRaises(WorkLimit),
        ):
            run_cube(self.geometry, FailingQuota(), self.directory)
        self.assertFalse((self.directory / "cube.fits").exists())

    def test_complete_empty_cube_reports_no_data_without_assets(self):
        _, raw = make_source(empty=True)
        self.s3 = FakeS3(raw)
        result = self.build_cube()
        self.assertEqual(result["kind"], "cube")
        self.assertFalse(result["available"])
        self.assertEqual(result["assets"], {})
        self.assertEqual(self.quota.stages[-1][1]["channels_processed"], 100)
        self.assertFalse((self.directory / "cube.fits").exists())

    def test_hpx_boundary_and_polar_facet_wrap_use_valid_edge_pixels(self):
        from spectral_products import _tile_coordinates

        class BoundaryWcs:
            def all_world2pix(self, longitude, latitude, origin):
                longitude = np.asarray(longitude)
                latitude = np.asarray(latitude)
                return np.where(longitude == 180, -48000.0, 15.500000001), np.where(
                    latitude == 89.9, 7.0, 8.0
                )

            def all_pix2world(self, x, y, origin):
                return np.where(y == 7, 0.0, 180.0), np.where(y == 7, 89.9, 89.8)

        with patch("spectral_products.TILE_SIDE", SIDE):
            x, y = _tile_coordinates(
                BoundaryWcs(), np.array([0.0, 180.0]), np.array([89.9, 89.8])
            )
        np.testing.assert_array_equal(x, [15, 15])
        np.testing.assert_array_equal(y, [7, 8])


if __name__ == "__main__":
    unittest.main()
