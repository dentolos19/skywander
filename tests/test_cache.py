import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src/backend"))

import truststore

truststore.inject_into_ssl()

from cache import cutout_key, fetch_cached_fits
from helpers.fixtures import configuration, make_fits, observation


class SourceCacheTests(unittest.TestCase):
    def setUp(self):
        (Path.cwd() / ".tmp").mkdir(exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=Path.cwd() / ".tmp")
        self.directory = Path(self.temp.name)
        self.cache = self.directory / "cache"
        self.region = configuration()["regions"][0]
        self.product = observation()
        self.fetch = Mock(side_effect=lambda _, path, region: make_fits(path, region))

    def tearDown(self):
        self.temp.cleanup()

    def download(self, product=None, output="source.fits"):
        return fetch_cached_fits(
            product or self.product,
            self.directory / output,
            self.region,
            self.cache,
            self.fetch,
        )

    def test_persistent_hit_after_work_directory_is_removed(self):
        self.assertFalse(self.download())
        original = (self.directory / "source.fits").read_bytes()
        (self.directory / "source.fits").unlink()
        self.assertTrue(self.download(output="next-run.fits"))
        self.assertEqual(self.fetch.call_count, 1)
        self.assertEqual((self.directory / "next-run.fits").read_bytes(), original)

    def test_identity_separates_geometry_detector_revision_and_processing_rules(self):
        initial = cutout_key(self.product, self.region)
        for key in ("ra", "dec", "size_deg", "pixel_scale_arcsec"):
            self.assertNotEqual(
                initial,
                cutout_key(self.product, {**self.region, key: self.region[key] + 0.01}),
            )
        self.assertNotEqual(
            initial, cutout_key(observation(detector="SPHEREx-D2"), self.region)
        )
        self.assertNotEqual(initial, cutout_key(observation(version=28), self.region))
        with patch("cache.PIPELINE_VERSION", "changed"):
            self.assertNotEqual(initial, cutout_key(self.product, self.region))
        # Band and date changes reuse pixels; prepare rechecks calibration and timestamps.
        changed = {
            **self.region,
            "name": "Renamed",
            "wavelengths": [],
            "end": self.region["start"],
        }
        self.assertEqual(initial, cutout_key(self.product, changed))

    def test_corrupt_missing_marker_and_partial_files_are_not_hits(self):
        self.download()
        cached = next(self.cache.glob("*.fits"))
        cached.write_bytes(b"corrupted")
        self.assertFalse(self.download())
        cached.with_suffix(".sha256").write_bytes(b"x" * 64)
        self.assertFalse(self.download())
        cached.with_suffix(".sha256").unlink()
        partial = self.cache / "interrupted.fits.part"
        partial.write_bytes(b"incomplete")
        self.assertFalse(self.download())
        self.assertFalse(partial.exists())
        self.assertEqual(self.fetch.call_count, 4)

    def test_failed_download_is_retryable_without_committing_a_cache_entry(self):
        def failed(_, path, region):
            path.write_bytes(b"partial")
            path.with_suffix(".fits.part").write_bytes(b"partial")
            raise OSError("Archive unavailable")

        self.fetch.side_effect = failed
        with self.assertRaises(OSError):
            self.download()
        self.assertFalse(list(self.cache.glob("*.fits")))
        self.assertFalse(list(self.cache.glob("*.part")))
        self.fetch.side_effect = lambda _, path, region: make_fits(path, region)
        self.assertFalse(self.download())
        self.assertTrue(self.download())

    def test_lru_size_limit_and_download_boundary_apply_to_cached_files(self):
        self.download()
        size = (self.directory / "source.fits").stat().st_size
        with patch("cache.MAX_CACHE_BYTES", size * 2):
            self.download(observation(1))
            self.assertTrue(self.download())
            self.download(observation(2))
            self.assertEqual(len(list(self.cache.glob("*.fits"))), 2)
            self.assertFalse(
                (
                    self.cache / f"{cutout_key(observation(1), self.region)}.fits"
                ).exists()
            )
        with (
            patch("cache.MAX_FITS_BYTES", 1),
            self.assertRaisesRegex(ValueError, "size limit"),
        ):
            self.download()
        self.assertFalse(list(self.cache.glob("*.part")))

    def test_cache_hit_still_validates_source_location(self):
        self.download()
        invalid = {**self.product, "source_metadata": {}}
        with self.assertRaises(ValueError):
            self.download(invalid)
        self.assertEqual(self.fetch.call_count, 1)

    def test_concurrent_requests_share_one_complete_download(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(
                pool.map(
                    lambda index: self.download(output=f"source-{index}.fits"), range(2)
                )
            )
        self.assertEqual(sorted(results), [False, True])
        self.assertEqual(self.fetch.call_count, 1)
        self.assertEqual(
            (self.directory / "source-0.fits").read_bytes(),
            (self.directory / "source-1.fits").read_bytes(),
        )
