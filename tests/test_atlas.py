"""Scientific and HiPS checks for requested sky regions."""

import copy
import sys
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path

import truststore

truststore.inject_into_ssl()
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src/backend"))

import numpy as np
from align import Rejected, make_output_wcs
from astropy import units as u
from astropy.io import fits
from astropy_healpix import HEALPix
from atlas import fragment, prepare_source
from fixtures import ROOT, configuration, make_fits, observation
from hips import export_hips, nested_pixels, tile_coordinates
from PIL import Image
from reproject import reproject_interp


def atlas_config():
    config = configuration()
    config["weekly"] = True
    region = copy.deepcopy(config["regions"][0])
    region["start"] = datetime(2026, 7, 20, tzinfo=UTC)
    region["end"] = datetime(2026, 8, 17, tzinfo=UTC)
    region["id"] = "synthetic-atlas"
    region["region_id"] = "00000000-0000-5000-8000-000000000001"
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
        (ROOT / ".tmp").mkdir(exist_ok=True)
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
        valid = source["inside"]
        expected, _ = reproject_interp(
            (np.where(valid, source["data"], 0), source["wcs"]),
            source["target"],
            shape_out=source["shape"],
        )
        weights, _ = reproject_interp(
            (valid.astype(float), source["wcs"]),
            source["target"],
            shape_out=source["shape"],
        )
        nearest, _ = reproject_interp(
            (valid.astype(float), source["wcs"]),
            source["target"],
            shape_out=source["shape"],
            order="nearest-neighbor",
        )
        expected = np.divide(
            expected,
            weights,
            out=np.full(source["shape"], np.nan),
            where=(weights > 0) & (nearest > 0.5),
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
            mask,
            wcs,
            [10, 100],
            self.directory / "hips",
            "synthetic",
        )
        self.assertTrue(index["6"])
        self.assertTrue((self.directory / "hips/a/properties").is_file())
        seen_transparent = seen_opaque = False
        for path in paths["a"]:
            if not path.name.startswith("Npix"):
                continue
            alpha = np.asarray(Image.open(path))[:, :, 3]
            self.assertEqual(alpha.shape, (512, 512))
            if "Norder6" in str(path):
                self.assertTrue(np.isin(alpha, [0, 255]).all())
                seen_transparent |= bool((alpha == 0).any())
                seen_opaque |= bool((alpha == 255).any())
        self.assertTrue(seen_transparent and seen_opaque)
        for ra, dec in ((359.999, 0), (0.001, 0), (270, 89.999), (30, -89.999)):
            hp = HEALPix(nside=64, order="nested")
            pixel = int(hp.lonlat_to_healpix(ra * u.deg, dec * u.deg))
            lon, lat = tile_coordinates(6, pixel)
            fine = HEALPix(nside=64 * 512, order="nested")
            indices = fine.lonlat_to_healpix(lon, lat)
            np.testing.assert_array_equal(indices // 512**2, pixel)

    def test_hips_coord_cache_and_unchanged_tile_reuse_match_fresh_export(self):
        wcs, shape = make_output_wcs(self.atlas)
        mask = np.ones(shape, dtype=bool)
        coord_cache = {}
        previous_tiles = {}
        first_paths, first_tiles = export_hips(
            self.part["image"],
            mask,
            wcs,
            [10, 100],
            self.directory / "hips-1",
            "day-1",
            coord_cache=coord_cache,
            previous_tiles=previous_tiles,
        )
        self.assertTrue(coord_cache)
        second_paths, second_tiles = export_hips(
            self.part["image"],
            mask,
            wcs,
            [10, 100],
            self.directory / "hips-2",
            "day-2",
            coord_cache=coord_cache,
            previous_tiles=previous_tiles,
            changed_mask=np.zeros(shape, dtype=bool),
        )
        self.assertEqual(first_tiles, second_tiles)
        for p1, p2 in zip(first_paths["a"], second_paths["a"], strict=True):
            if p1.suffix == ".png":
                self.assertEqual(p1.read_bytes(), p2.read_bytes())
