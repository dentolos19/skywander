"""Scientific difference preserves masks, uncertainty and independent-epoch provenance."""

import sys
import unittest
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import MagicMock, patch

import numpy as np
from astropy.wcs import WCS
from scipy import ndimage, sparse

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src/backend"))
from calibrated_difference import (
    UnusableSource,
    convolution,
    difference_pair,
    image_corners,
    interpolation,
    psf_mask,
    run_difference,
    source_revision,
    validate,
    validate_registration,
)


class DifferenceTest(unittest.TestCase):
    def test_psf_zone_boundary_masks_pixels_without_discarding_the_field(self):
        hdul = {
            "EPSF": MagicMock(
                data={"XCENTER": np.array([1.0, 5.0]), "YCENTER": np.array([1.0, 1.0])}
            )
        }
        valid = psf_mask(hdul, (slice(0, 3), slice(0, 7)), 0)
        self.assertTrue(valid[:, :3].all())
        self.assertFalse(valid[:, 4:].any())
        self.assertTrue(valid.any())

    def test_epoch_contract_and_canonical_channels(self):
        params = {
            "kind": "difference",
            "ra": 360,
            "dec": 15,
            "size_deg": 0.05,
            "channel": 9,
            "epoch_a": {"start_date": "2026-07-09", "end_date": "2026-07-09"},
            "epoch_b": {"start_date": "2026-07-11", "end_date": "2026-07-11"},
        }
        self.assertEqual(len(validate(params)), 2)
        for changed in (
            {"channel": 50},
            {"size_deg": 0.11},
            {"epoch_b": {"start_date": "2026-07-09", "end_date": "2026-07-10"}},
            {"epoch_a": {"start_date": "20260709", "end_date": "2026-07-09"}},
            {"epoch_b": {"start_date": "2028-01-01", "end_date": "2028-01-01"}},
        ):
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                validate({**params, **changed})

    def test_composed_operator_accounts_for_reprojection_covariance(self):
        y, x = np.indices((5, 5), dtype=float)
        resample, good = interpolation(
            (5, 5), (y + 0.5, x + 0.5), np.ones((6, 6), dtype=bool)
        )
        blur, good = convolution((5, 5), np.ones((3, 3)) / 9, good)
        combined = blur @ resample
        native_variance = np.ones(36)
        exact = np.asarray(combined.power(2) @ native_variance)
        naive = np.asarray(blur.power(2) @ (resample.power(2) @ native_variance))
        self.assertTrue(good[2, 2])
        self.assertAlmostEqual(exact[12], np.sum(combined.toarray()[12] ** 2))
        self.assertGreater(exact[12], naive[12])

    def test_cross_convolution_static_and_variable_sources(self):
        shape = (35, 35)
        scene = np.zeros(shape)
        for y, x, flux in ((8, 8, 100), (8, 25, 80), (25, 8, 120), (25, 25, 110)):
            scene[y, x] = flux
        psf_a = np.array([[0, 1, 0], [1, 4, 1], [0, 1, 0]], dtype=float) / 8
        psf_b = np.array([[1, 2, 1], [2, 4, 2], [1, 2, 1]], dtype=float) / 16
        changed = scene.copy()
        changed[17, 17] = 8
        identity = sparse.identity(scene.size, format="csr")
        common = {
            "operator": identity,
            "valid": np.ones(shape, bool),
            "variance": np.full(scene.size, 0.01),
            "wave": np.ones(shape),
            "bandwidth": np.full(shape, 0.02),
        }
        first = {
            **common,
            "image": ndimage.convolve(scene, psf_a).ravel(),
            "kernel": psf_a,
            "source": {"uri": "a", "observation_id": "a", "detector": 1},
        }
        second = {
            **common,
            "image": ndimage.convolve(changed, psf_b).ravel(),
            "kernel": psf_b,
            "source": {"uri": "b", "observation_id": "b", "detector": 1},
        }
        result = difference_pair(first, second, shape)
        self.assertGreater(result["image"][17, 17], 0)
        self.assertAlmostEqual(result["image"][8, 8], 0, places=10)
        self.assertGreater(result["registration"]["matched_stars"], 2)
        self.assertTrue(np.isfinite(result["variance"][17, 17]))
        self.assertGreater(result["variance"][17, 17], 0)
        self.assertFalse(result["valid"][0, 0])
        with self.assertRaises(ValueError):
            difference_pair(first, {**second, "source": first["source"]}, shape)
        with self.assertRaises(UnusableSource):
            difference_pair(first, {**second, "wave": np.full(shape, 1.1)}, shape)

    def test_psf_shape_gate_checks_the_matched_star_positions(self):
        shape = (35, 35)
        first, second = np.zeros(shape), np.zeros(shape)
        for y, x in ((8, 8), (8, 25), (25, 8), (25, 25)):
            first[y, x] = second[y, x] = 100
            # Equal central flux and position, but an incompatible PSF halo.
            second[y - 2, x - 2 : x + 3] = 10
            second[y + 2, x - 2 : x + 3] = 10
            second[y - 1 : y + 2, x - 2] = 10
            second[y - 1 : y + 2, x + 2] = 10
        variance = np.ones(shape)
        with self.assertRaisesRegex(UnusableSource, "PSF shapes"):
            validate_registration(
                first, second, variance, variance, np.ones(shape, bool)
            )

    def test_index_warning_only_applies_to_unconfirmed_index_discovery(self):
        params = {
            "kind": "difference",
            "ra": 15,
            "dec": 15,
            "size_deg": 0.05,
            "channel": 9,
            "epoch_a": {"start_date": "2026-07-09", "end_date": "2026-07-09"},
            "epoch_b": {"start_date": "2026-07-11", "end_date": "2026-07-11"},
        }
        base = {"detector": 1, "subchannel": 10, "low": 0.9, "high": 0.95, "etag": "v1"}

        def product(day, source, complete):
            return {
                "source_id": f"s3://nasa-irsa-spherex/dr1/example-{day}",
                "source_url": f"https://example.invalid/{day}",
                "detector": "SPHEREx-D1",
                "observation_id": str(day),
                "processing_version": "v1",
                "revision": [1],
                "observed_at": datetime(2026, 7, day, 12, tzinfo=UTC),
                "source_metadata": {
                    "discovery_source": source,
                    "index_complete": complete,
                },
            }

        with (
            patch("calibrated_difference.public_s3"),
            patch("calibrated_difference.load_channel", return_value=base),
            patch(
                "calibrated_difference.load_calibration", return_value={"etag": "cal"}
            ),
            patch("calibrated_difference.s3fs.S3FileSystem"),
            patch(
                "calibrated_difference.cloud_location",
                return_value="s3://nasa-irsa-spherex/dr1/example",
            ),
            patch(
                "calibrated_difference.source_revision",
                side_effect=lambda _c, p, _i, _d, _q: p,
            ),
            patch(
                "calibrated_difference.source_frame",
                side_effect=UnusableSource("masked"),
            ),
            patch(
                "calibrated_difference.discover",
                side_effect=[[product(9, "irsa", False)], [product(11, "index", None)]],
            ),
        ):
            result = run_difference(params, MagicMock(), Path(".tmp"))
        self.assertFalse(result["epochs"]["a"]["index_incomplete"])
        self.assertTrue(result["epochs"]["b"]["index_incomplete"])

    def test_resume_reuses_frozen_inventory_and_calibration_revision(self):
        params = {
            "kind": "difference",
            "ra": 360,
            "dec": 15,
            "size_deg": 0.05,
            "channel": 9,
            "epoch_a": {"start_date": "2026-07-09", "end_date": "2026-07-09"},
            "epoch_b": {"start_date": "2026-07-11", "end_date": "2026-07-11"},
        }
        base = {"detector": 1, "subchannel": 10, "low": 0.9, "high": 0.95, "etag": "v1"}
        quota = MagicMock()
        with (
            patch("calibrated_difference.public_s3"),
            patch("calibrated_difference.load_channel", return_value=base),
            patch("calibrated_difference.s3fs.S3FileSystem"),
            patch("calibrated_difference.discover", return_value=[]) as lookup,
        ):
            result = run_difference(params, quota, Path(".tmp"))
            self.assertFalse(result["available"])
            self.assertEqual(lookup.call_count, 2)
            inventory = quota.stage.call_args_list[-1].args[2]
            self.assertEqual(inventory["parameters"]["ra"], 0)
            lookup.reset_mock()
            resumed = run_difference(
                {**params, "_inventory": inventory}, quota, Path(".tmp")
            )
            self.assertFalse(resumed["available"])
            lookup.assert_not_called()
        with (
            patch("calibrated_difference.public_s3"),
            patch(
                "calibrated_difference.load_channel",
                return_value={**base, "etag": "v2"},
            ),
            patch("calibrated_difference.s3fs.S3FileSystem"),
            self.assertRaisesRegex(ValueError, "calibration revision"),
        ):
            run_difference({**params, "_inventory": inventory}, quota, Path(".tmp"))

    def test_source_revision_enforces_epoch_identity_and_etag(self):
        key = "qr3/level2/2026W28_2A/l2b-v27-2026-276/1/level2_testD1_spx_l2b-v27-2026-276.fits"
        source = {
            "source_id": f"s3://nasa-irsa-spherex/{key}",
            "source_url": f"https://irsa.ipac.caltech.edu/ibe/data/spherex/{key}",
            "observed_at": "2026-07-09T12:00:00+00:00",
            "detector": "SPHEREx-D1",
            "etag": '"old"',
            "source_metadata": {
                "cloud_access": {
                    "aws": {
                        "bucket_name": "nasa-irsa-spherex",
                        "region": "us-east-1",
                        "key": key,
                    }
                }
            },
        }
        interval = (datetime(2026, 7, 9, tzinfo=UTC), datetime(2026, 7, 10, tzinfo=UTC))
        client = MagicMock()
        client.head_object.return_value = {"ETag": '"old"', "ContentLength": 100}
        self.assertEqual(
            source_revision(client, source, interval, "SPHEREx-D1", MagicMock())[
                "etag"
            ],
            '"old"',
        )
        client.head_object.return_value["ETag"] = '"new"'
        with self.assertRaisesRegex(ValueError, "frozen source"):
            source_revision(client, source, interval, "SPHEREx-D1", MagicMock())

    def test_corners_follow_flipped_png_order_for_asymmetric_grid(self):
        wcs = WCS(naxis=2)
        wcs.wcs.crpix = [2.5, 1.5]
        wcs.wcs.crval = [45, -20]
        wcs.wcs.cdelt = [-0.01, 0.02]
        wcs.wcs.ctype = ["RA---TAN", "DEC--TAN"]
        corners = np.asarray(image_corners(wcs, (3, 5)))
        x, y = wcs.all_world2pix(corners[:, 0], corners[:, 1], 0)
        np.testing.assert_allclose(x, [-0.5, 4.5, 4.5, -0.5], atol=1e-9)
        np.testing.assert_allclose(y, [2.5, 2.5, -0.5, -0.5], atol=1e-9)


if __name__ == "__main__":
    unittest.main()
