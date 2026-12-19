"""The spectrum photometry recovers an injected star, ignores flagged pixels and reports honest errors."""

import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from typing import ClassVar
from unittest.mock import patch

import numpy as np
from astropy.time import Time

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src/backend"))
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


def measurement_hdus(image, variance, flags):
    epsf = np.zeros(
        1, dtype=[("XCENTER", float), ("YCENTER", float), ("EPSF", float, (33, 33))]
    )
    epsf["XCENTER"], epsf["YCENTER"] = HALF, HALF
    epsf["EPSF"][0] = gaussian_psf()
    return {
        "IMAGE": SimpleNamespace(
            header={"NAXIS1": SIZE, "NAXIS2": SIZE, "OMEGA_MEDIAN": 38.0},
            section=image,
        ),
        "VARIANCE": SimpleNamespace(section=variance),
        "FLAGS": SimpleNamespace(section=flags, header={}),
        "EPSF": SimpleNamespace(data=epsf),
    }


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

    def test_measurement_preserves_provenance_and_rejects_saturated_or_invalid_data(
        self,
    ):
        from spectrum import MASKED, measure_point

        image, variance, flags = scene(500.0, 20.0, (0.0, 0.0), 0.5, seed=9)
        hdus = measurement_hdus(image, variance, flags)
        row = {
            "energy_bandpassname": "SPHEREx-D1",
            "observed_at": "2026-07-10T12:00:00+00:00",
            "source_id": "s3://nasa-irsa-spherex/dr1/level2/source.fits",
            "release": "dr1",
        }
        with (
            patch("spectrum.WCS") as wcs,
            patch("spectrum.wavelength_at_position", return_value=(1.0, 0.024)) as wave,
        ):
            wcs.return_value.all_world2pix.return_value = (HALF, HALF)
            point = measure_point(hdus, row, 1, 1)
            self.assertEqual(point["source_id"], row["source_id"])
            self.assertEqual(point["release"], "dr1")
            self.assertTrue(np.isfinite(point["flux_jy"]))
            self.assertGreater(point["error_jy"], 0)
            self.assertEqual(point["bandwidth_um"], 0.024)

            flags[HALF - 2 : HALF + 3, HALF - 2 : HALF + 3] = 1 << 15
            self.assertEqual(measure_point(hdus, row, 1, 1), MASKED)
            wave.return_value = (1.0, 0.0)
            with self.assertRaisesRegex(ValueError, "spectral wavelength or bandwidth"):
                measure_point(hdus, row, 1, 1)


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


def archive_row(
    index, observed_at, *, release="qr3", revision="l2b-v27-2026-222", detector=1
):
    observation_id = f"synthetic-{index}"
    key = f"{release}/level2/test/{revision}/{detector}/level2_{observation_id}D{detector}_spx_{revision}.fits"
    return {
        "obs_publisher_did": f"s3://nasa-irsa-spherex/{key}",
        "obs_id": observation_id,
        "energy_bandpassname": f"SPHEREx-D{detector}",
        "access_url": f"https://irsa.ipac.caltech.edu/ibe/data/spherex/{key}",
        "access_format": "image/fits",
        "cloud_access": {
            "aws": {
                "bucket_name": "nasa-irsa-spherex",
                "region": "us-east-1",
                "key": key,
            }
        },
        "t_min": Time(observed_at).mjd,
    }


class DiscoveryTest(unittest.TestCase):
    def test_archive_failure_is_actionable_and_does_not_expose_exception_details(self):
        from spectrum import handle

        with patch(
            "spectrum.spectrum", side_effect=OSError("private storage credentials")
        ):
            status, body = handle(
                {"ra": "1", "dec": "1", "start": "2026-07-01", "end": "2026-08-01"}
            )
        self.assertEqual(status, 502)
        self.assertIn("Wait a minute", body["error"])
        self.assertNotIn("private", body["error"])

    def test_over_limit_returns_actionable_error_without_reading_fits(self):
        from spectrum import MAX_EXPOSURES, handle

        rows = [archive_row(i, "2026-07-10T12:00:00") for i in range(MAX_EXPOSURES + 1)]
        with (
            patch("discover.query_window", return_value=rows),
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

        july = archive_row(1, "2026-07-31T12:00:00", release="dr1")
        boundary = archive_row(2, "2026-08-01T00:00:00")
        end = archive_row(3, "2026-08-02T00:00:00")
        with (
            patch("discover.query_window", return_value=[july, boundary, end]) as query,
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
        self.assertEqual(query.call_args.args[0]["collection"], "spherex_dr1_qr3")

    def test_newest_unique_exposures_keep_release_and_revision_provenance(self):
        from spectrum import handle

        date = "2026-07-10T12:00:00"
        old = archive_row(1, date, release="dr1")
        old["index_complete"] = False
        newer = archive_row(1, date, release="dr1", revision="l2b-v27-2026-223")
        retry = archive_row(1, date, revision="l2b_retry-v27-2026-223")
        second_detector = archive_row(1, date, release="dr1", detector=2)

        def point(_filesystem, row, _ra, _dec):
            return {
                "wavelength_um": 1.0,
                "observed_at": row["observed_at"],
                "source_id": row["source_id"],
                "release": row["release"],
            }

        with (
            patch(
                "discover.query_window",
                return_value=[old, newer, retry, second_detector],
            ),
            patch("s3fs.S3FileSystem"),
            patch("spectrum.read_point", side_effect=point),
        ):
            status, body = handle(
                {"ra": "1", "dec": "1", "start": "2026-07-01", "end": "2026-08-01"}
            )
        self.assertEqual(status, 200)
        self.assertEqual(body["engine"], 9)
        self.assertFalse(body["index_complete"])
        self.assertEqual(body["covering"], 2)
        self.assertEqual(
            {(point["source_id"], point["release"]) for point in body["points"]},
            {
                (retry["obs_publisher_did"], "qr3"),
                (second_detector["obs_publisher_did"], "dr1"),
            },
        )

    def test_duplicate_revisions_do_not_consume_the_exposure_limit(self):
        from spectrum import MASKED, handle

        rows = [
            archive_row(i, "2026-07-10T12:00:00", revision=revision)
            for i in range(70)
            for revision in ("l2b-v27-2026-222", "l2b_retry-v27-2026-222")
        ]
        with (
            patch("discover.query_window", return_value=rows),
            patch("s3fs.S3FileSystem"),
            patch("spectrum.read_point", return_value=MASKED),
        ):
            status, body = handle(
                {"ra": "1", "dec": "1", "start": "2026-07-01", "end": "2026-08-01"}
            )
        self.assertEqual(status, 200)
        self.assertEqual(body["covering"], 70)
        self.assertEqual(body["masked"], 70)
        self.assertEqual(body["points"], [])


if __name__ == "__main__":
    unittest.main()
