"""The spectrum photometry recovers an injected star, ignores flagged pixels and reports honest errors."""

import sys
import unittest
from pathlib import Path
from typing import ClassVar
from unittest.mock import patch

import numpy as np
from astropy.time import Time

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src-worker"))
from spectrum import (
    BAD_BITS,
    HALF,
    MIN_COVERAGE,
    MIN_PIXELS,
    OVERSAMPLE,
    PSF_CENTRE,
    PSF_SIZE,
    contamination,
    fit_point_source,
    flag_masks,
    pixel_model,
)

SIZE = 2 * HALF + 1


def gaussian_psf(fwhm_pixels=2.4):
    sigma = fwhm_pixels * OVERSAMPLE / 2.355
    axis = np.arange(PSF_SIZE) - PSF_CENTRE
    grid = np.exp(-(axis[:, None] ** 2 + axis[None, :] ** 2) / (2 * sigma**2))
    return grid / grid.sum()


def scene(amplitude, background, offset, noise, seed):
    rng = np.random.default_rng(seed)
    model = pixel_model(gaussian_psf(), offset)
    image = amplitude * model + background + rng.normal(0, noise, model.shape)
    variance = np.full(model.shape, noise**2)
    return image, variance, np.zeros(model.shape, dtype=np.int64)


class PhotometryTest(unittest.TestCase):
    def test_pixel_model_keeps_the_flux(self):
        model = pixel_model(gaussian_psf(), (0.3, -0.4))
        self.assertAlmostEqual(model.sum(), 1.0, places=2)
        self.assertEqual(model.shape, (SIZE, SIZE))

    def test_recovers_flux_background_and_offset_source(self):
        image, variance, flags = scene(500.0, 20.0, (0.3, -0.4), 0.5, seed=1)
        amplitude, error, chi2, pixels, _ = fit_point_source(
            image, variance, flags, gaussian_psf(), (0.3, -0.4)
        )
        self.assertLess(abs(amplitude - 500.0), 4 * error)
        self.assertLess(error, 5.0)
        self.assertLess(chi2, 1.5)
        self.assertEqual(pixels, SIZE * SIZE)

    def test_bad_flagged_pixels_do_not_bias_the_fit(self):
        image, variance, flags = scene(500.0, 20.0, (0.0, 0.0), 0.5, seed=2)
        image[HALF + 1, HALF] = 1e6
        flags[HALF + 1, HALF] = 1024  # HOT
        amplitude, error, _, pixels, _ = fit_point_source(
            image, variance, flags, gaussian_psf(), (0.0, 0.0)
        )
        self.assertLess(abs(amplitude - 500.0), 4 * error)
        self.assertEqual(pixels, SIZE * SIZE - 1)

    def test_source_flag_alone_is_not_a_reason_to_mask(self):
        self.assertEqual(BAD_BITS & (1 << 21), 0)

    def test_mask_is_the_imagery_mask_plus_the_cross_detector_ghost(self):
        from inspect_fits import QUALITY_BAD_MASK

        self.assertEqual(BAD_BITS, (QUALITY_BAD_MASK | 1 << 23) & ~(1 << 29))

    def test_every_covering_exposure_is_counted_once(self):
        from spectrum import EDGE, FAILED, MASKED, tally

        point = {"wavelength_um": 1.0}
        result = tally([MASKED] * 46 + [EDGE] + [point, FAILED])
        self.assertEqual(
            result["covering"],
            len(result["points"])
            + result["masked"]
            + result["edge"]
            + result["failed"],
        )
        self.assertEqual(
            (result["masked"], result["edge"], result["failed"]), (46, 1, 1)
        )

    def test_too_few_usable_pixels_gives_no_measurement(self):
        image, variance, flags = scene(500.0, 20.0, (0.0, 0.0), 0.5, seed=3)
        flags[: SIZE - 2, :] = 64  # NONFUNC
        self.assertGreater(SIZE * SIZE - (SIZE - 2) * SIZE, 0)
        self.assertLess(SIZE * SIZE - (SIZE - 2) * SIZE, MIN_PIXELS)
        self.assertIsNone(
            fit_point_source(image, variance, flags, gaussian_psf(), (0.0, 0.0))
        )

    def test_reports_how_much_of_the_source_light_is_on_usable_pixels(self):
        image, variance, flags = scene(500.0, 20.0, (0.0, 0.0), 0.5, seed=5)
        clean = fit_point_source(image, variance, flags, gaussian_psf(), (0.0, 0.0))
        self.assertGreater(clean[4], 0.99)
        # A saturated star: the pixels at its core are masked, so most of its light has no data.
        flags[HALF - 2 : HALF + 3, HALF - 2 : HALF + 3] = 1 << 15
        masked = fit_point_source(image, variance, flags, gaussian_psf(), (0.0, 0.0))
        self.assertLess(masked[4], MIN_COVERAGE)

    def test_missing_pixels_are_skipped(self):
        image, variance, flags = scene(500.0, 20.0, (0.0, 0.0), 0.5, seed=4)
        image[0, :] = np.nan
        _, _, _, pixels, _ = fit_point_source(
            image, variance, flags, gaussian_psf(), (0.0, 0.0)
        )
        self.assertEqual(pixels, SIZE * SIZE - SIZE)


class ContaminationTest(unittest.TestCase):
    MASKS: ClassVar[dict[str, int]] = {
        "GHOST": 1 << 22,
        "HALO": 1 << 28,
        "SOURCE": 1 << 21,
        "HOT": 1 << 10,
    }

    def test_reads_plane_names_and_masks_from_the_header(self):
        header = {
            "MSKN0022": "GHOST   ",
            "MSKM0022": 4194304,
            "MSKN0021": "SOURCE",
            "MSKM0021": 2097152,
            "BITPIX": 32,
        }
        self.assertEqual(flag_masks(header), {"GHOST": 4194304, "SOURCE": 2097152})

    def test_separates_window_flags_from_flags_at_the_source(self):
        flags = np.zeros((SIZE, SIZE), dtype=np.int64)
        flags[0, 0] = self.MASKS["HALO"]  # far corner of the window
        flags[HALF, HALF] |= self.MASKS["GHOST"]  # on the source
        near, at_source = contamination(flags, self.MASKS)
        self.assertEqual(sorted(near), ["GHOST", "HALO"])
        self.assertEqual(at_source, ["GHOST"])

    def test_ignores_non_contamination_planes(self):
        flags = np.full(
            (SIZE, SIZE), self.MASKS["SOURCE"] | self.MASKS["HOT"], dtype=np.int64
        )
        self.assertEqual(contamination(flags, self.MASKS), ([], []))


class DiscoveryTest(unittest.TestCase):
    def test_over_limit_returns_actionable_error_without_reading_fits(self):
        from spectrum import MAX_EXPOSURES, handle

        rows = [
            {"t_min": Time("2026-07-10T12:00:00").mjd} for _ in range(MAX_EXPOSURES + 1)
        ]
        with (
            patch("spectrum.query_window", return_value=rows),
            patch("s3fs.S3FileSystem") as filesystem,
        ):
            status, body = handle(
                {"ra": "1", "dec": "1", "start": "2026-07-01", "end": "2026-08-01"}
            )
        self.assertEqual(status, 400)
        self.assertIn("Choose a shorter date range", body["error"])
        filesystem.assert_not_called()

    def test_month_boundaries_and_end_date_do_not_duplicate_exposures(self):
        from spectrum import handle

        july = {"t_min": Time("2026-07-31T12:00:00").mjd}
        boundary = {"t_min": Time("2026-08-01T00:00:00").mjd}
        end = {"t_min": Time("2026-08-02T00:00:00").mjd}
        with (
            patch(
                "spectrum.query_window", side_effect=[[july, boundary], [boundary, end]]
            ),
            patch("s3fs.S3FileSystem"),
            patch(
                "spectrum.read_point",
                side_effect=lambda fs, row, ra, dec: {
                    "wavelength_um": 1.0,
                    "observed_at": row["observed_at"],
                },
            ),
        ):
            status, body = handle(
                {"ra": "1", "dec": "1", "start": "2026-07-31", "end": "2026-08-02"}
            )
        self.assertEqual(status, 200)
        self.assertEqual(body["covering"], 2)
        self.assertEqual(len(body["points"]), 2)


if __name__ == "__main__":
    unittest.main()
