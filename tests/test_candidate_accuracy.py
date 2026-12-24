"""Position fitting and chromatic-confounding controls, independent of linking success."""

import sys
import unittest
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src/backend"))

import numpy as np
from align import make_output_wcs
from candidate_validation import (
    Context,
    common_motion,
    evaluate_rules,
    spectral_motion,
    stationary_counterparts,
)
from helpers.candidate_evaluation import known_recovery, recovered
from scipy.special import erf
from source_detection import Detection, FrameData, _centroid, detect_frame, fit_centroid
from track_association import Linked, TangentPlane, Track, project

REGION = {"ra": 20.0, "dec": 10.0, "size_deg": 0.05, "pixel_scale_arcsec": 6.2}


def profile(shape, x, y, flux=150, sigma=0.55):
    yy, xx = np.indices(shape)
    width = np.sqrt(2) * sigma
    px = (erf((xx + 0.5 - x) / width) - erf((xx - 0.5 - x) / width)) / 2
    py = (erf((yy + 0.5 - y) / width) - erf((yy - 0.5 - y) / width)) / 2
    return flux * px * py


class AstrometryTests(unittest.TestCase):
    def test_numerical_failure_rejects_only_that_centroid(self):
        image = profile((17, 17), 8, 8)
        initial = _centroid(image, np.ones(image.shape, bool), 8, 8)
        with patch(
            "source_detection.least_squares", side_effect=ValueError("invalid fit")
        ):
            self.assertIsNone(fit_centroid(image, np.ones(image.shape), 8, 8, initial))

    def test_integrated_fits_reduce_centroid_error_across_pixel_phases(self):
        rng = np.random.default_rng(171)
        fitted, moments = [], []
        for _ in range(40):
            x, y = rng.uniform(7.5, 8.5, 2)
            image = profile((17, 17), x, y) + rng.normal(0, 1, (17, 17))
            ix, iy = round(x), round(y)
            initial = _centroid(image, np.ones(image.shape, bool), ix, iy)
            fit = fit_centroid(image, np.ones(image.shape), ix, iy, initial)
            self.assertIsNotNone(fit)
            assert fit is not None
            fitted.append(np.hypot(fit[0] - x, fit[1] - y))
            moments.append(np.hypot(initial[0] - x, initial[1] - y))
        self.assertLess(np.median(fitted), 0.5 * np.median(moments))
        self.assertLess(np.median(fitted), 0.04)

    def test_variance_suppresses_an_uncertain_bright_pixel(self):
        wcs, _ = make_output_wcs(REGION)
        rng = np.random.default_rng(4)
        image = rng.normal(0, 1, (64, 64))
        image[30, 30] = 100
        frame = FrameData("hot", datetime.now(UTC), image, wcs)
        self.assertTrue(
            any(
                np.hypot(d.x - 30, d.y - 30) < 2 for d in detect_frame(frame).detections
            )
        )
        frame.variance = np.ones(image.shape)
        frame.variance[30, 30] = 10_000
        self.assertFalse(
            any(
                np.hypot(d.x - 30, d.y - 30) < 2 for d in detect_frame(frame).detections
            )
        )
        frame.variance = np.ones((2, 2))
        with self.assertRaises(ValueError):
            detect_frame(frame)

    def test_blended_profile_fails_the_single_source_residual_check(self):
        wcs, _ = make_output_wcs(REGION)
        image = profile((64, 64), 30, 30, 1000) + profile((64, 64), 31.6, 30, 900)
        image += np.random.default_rng(44).normal(0, 1, image.shape)
        frame = FrameData(
            "blend", datetime.now(UTC), image, wcs, variance=np.ones(image.shape)
        )
        result = detect_frame(frame)
        selected = [d for d in result.detections if np.hypot(d.x - 31, d.y - 30) < 3]
        self.assertTrue(selected)
        self.assertTrue(all(not d.centroid_valid for d in selected))
        projected, _ = project([frame], [selected], TangentPlane(20, 10))
        self.assertEqual(projected, [])


class ChromaticTests(unittest.TestCase):
    def case(self, velocity):
        wcs, _ = make_output_wcs(REGION)
        frames = [
            FrameData(
                str(i),
                datetime.now(UTC),
                np.ones((10, 10)),
                wcs,
                detector=1 if i < 3 else 4,
            )
            for i in range(6)
        ]
        times = np.array([0, 1, 2, 100, 101, 102.0])
        members = [
            Detection(
                i,
                0,
                0,
                30,
                1,
                1,
                1,
                0,
                10,
                1,
                1 if i < 3 else 3.5,
                0.02,
                0.05,
                east=velocity * times[i] + (0 if i < 3 else 100),
                north=0,
                sigma_arcsec=0.2,
            )
            for i in range(6)
        ]
        linked = Linked(members, times, [], np.zeros(6), np.zeros((6, 2)), 6.2)
        context = Context(
            "region",
            "grid",
            "motion",
            "run",
            datetime.now(UTC),
            datetime.now(UTC),
            TangentPlane(20, 10),
            frames,
        )
        return linked, members, context

    def test_static_color_offset_is_not_independent_motion(self):
        linked, members, context = self.case(0)
        report = spectral_motion(linked, members, context)
        self.assertTrue(report["constrained"])
        self.assertAlmostEqual(report["significance"], 0)

    def test_motion_survives_independent_band_offsets(self):
        linked, members, context = self.case(2)
        report = spectral_motion(linked, members, context)
        self.assertGreater(report["significance"], 3)
        self.assertLess(report["chi2_dof"], 1e-10)

    def test_one_epoch_per_band_is_not_an_independent_constraint(self):
        linked, members, context = self.case(2)
        linked.times_hr[:] = [0, 0, 0, 100, 100, 100]
        self.assertFalse(spectral_motion(linked, members, context)["constrained"])

    def test_search_size_raises_the_nominal_noise_screen(self):
        linked, members, context = self.case(2)
        track = Track(
            list(range(6)), False, {"motion_significance": 4.0, "chi2_dof": 1}
        )
        linked.detections = members
        features = {"mean_compact": 1.0, "flag_fraction": 0.0}
        match = {
            "check": "not_completed",
            "checked": 0,
            "median_offset_arcsec": None,
            "name": None,
        }

        def passed():
            return next(
                r["passed"]
                for r in evaluate_rules(linked, track, features, context, False, match)
                if r["rule"] == "search_significance"
            )

        linked.seeds = 1
        self.assertTrue(passed())
        linked.seeds = 200_000
        self.assertFalse(passed())
        track.fit["motion_significance"] = 7
        self.assertTrue(passed())

    def test_repeated_stationary_stars_explain_a_spurious_path(self):
        linked, members, _ = self.case(2)
        linked.times_hr = np.array([0.0, 10.0, 20.0])
        linked.detections = members[:3]
        for i, d in enumerate(linked.detections):
            d.east = i * 100.0
        linked.detections += [
            replace(members[0], frame=2),
            replace(members[2], frame=1),
        ]
        linked.tracks = [Track([0, 1, 2], False, {"speed": 10.0})]
        self.assertEqual(stationary_counterparts(linked, [0]), {0: 2})
        # One crossing is not enough to call the whole track a chain of stationary stars.
        linked.detections.pop()
        self.assertEqual(stationary_counterparts(linked, [0]), {0: 1})

    def test_recovery_requires_accepted_status_and_fixed_position_accuracy(self):
        linked, _, context = self.case(0)
        linked.times_hr = np.array([0.0, 10.0, 20.0])
        fake = {"positions": [[10.0, 10.0], [20.0, 10.0], [30.0, 10.0]]}
        detections: list[dict[str, Any]] = [
            {"observation_id": str(i), "x": point[0], "y": point[1]}
            for i, point in enumerate(fake["positions"])
        ]
        candidate = {
            "status": "artifact_suspect",
            "evidence": {
                "detections": detections,
                "fit": {"vx_arcsec_hr": -6.2, "vy_arcsec_hr": 0},
            },
        }
        outcome = {"linked": linked, "context": context, "candidates": [candidate]}
        self.assertFalse(recovered(outcome, fake))
        candidate["status"] = "eligible_for_review"
        self.assertTrue(recovered(outcome, fake))
        for d in detections:
            d["x"] += 0.75
            d["sigma_arcsec"] = 1000
        self.assertFalse(recovered(outcome, fake))

    def test_known_recovery_does_not_count_rejected_tracks(self):
        _, _, context = self.case(0)
        for frame in context.frames:
            frame.known_objects = [{"name": "Example", "vmag": 12, "covered": True}]
        candidate = {
            "status": "artifact_suspect",
            "evidence": {
                "known_match": {
                    "check": "matched",
                    "name": "Example",
                    "matched_exposures": 6,
                    "median_offset_arcsec": 0.2,
                }
            },
        }
        outcome = {"candidates": [candidate]}
        self.assertFalse(
            known_recovery(outcome, context.frames)["objects"][0]["recovered"]
        )
        candidate["status"] = "known_object_match"
        self.assertTrue(
            known_recovery(outcome, context.frames)["objects"][0]["recovered"]
        )


class CommonMotionTests(unittest.TestCase):
    def test_slow_mover_is_not_grouped_with_precise_near_zero_tracks(self):
        def track(vx):
            return Track(
                [0, 1, 2],
                False,
                {"vx": vx, "vy": 0.0, "sigma_v": 0.001, "motion_significance": 20.0},
            )

        tracks = [track(0.01) for _ in range(6)] + [track(0.5)]
        linked = Linked(
            [], np.array([0.0, 100.0]), tracks, np.zeros(2), np.zeros((2, 2)), 6.2
        )
        self.assertEqual(common_motion(linked, list(range(7))), set(range(6)))


if __name__ == "__main__":
    unittest.main()
