"""Candidate detection on synthetic scenes: stars, movers, noise, masks, artifacts and uneven timing."""

import os
import sys
import tempfile
import time
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src-worker"))

import numpy as np
from align import make_output_wcs
from anomaly_detection import FEATURES, explain, score_rankers
from astropy.io import fits
from candidate_evaluation import completeness, evaluate, fifty_percent
from candidate_validation import candidate_key, common_motion, decide
from detect_candidates import detect
from source_detection import Detection, FrameData, background_noise, detect_frame
from track_association import (
    Linked,
    TangentPlane,
    Track,
    fit_track,
    link_tracks,
    stationary_groups,
)

SIDE = 200
SCALE = 6.2
REGION = {
    "id": "synthetic",
    "ra": 237.58,
    "dec": -27.57,
    "size_deg": SIDE * SCALE / 3600,
    "pixel_scale_arcsec": SCALE,
    "start": datetime(2026, 8, 5, 0, tzinfo=UTC),
}
START = datetime(2026, 8, 5, 0, tzinfo=UTC)


def gaussian(shape, x, y, amplitude, sigma=0.6):
    yy, xx = np.indices(shape)
    return amplitude * np.exp(-((xx - x) ** 2 + (yy - y) ** 2) / (2 * sigma**2))


def scene(
    hours=tuple(range(0, 36, 3)),
    mover=((20.0, 100.0), (3.0, 0.5)),  # start pixel, pixels per hour
    mover_amplitude=40.0,
    seed=3,
    shift=True,
    block=None,
    flagged_path=False,
    names=True,
):
    """Frames sharing 40 fixed stars, with one mover and per-frame registration shifts."""
    wcs, shape = make_output_wcs(REGION)
    rng = np.random.default_rng(seed)
    stars = [
        (rng.uniform(8, SIDE - 8), rng.uniform(8, SIDE - 8), rng.uniform(15, 80))
        for _ in range(40)
    ]
    frames = []
    for index, hour in enumerate(hours):
        shift_yx = (0.2 * np.sin(index), -0.15 * np.cos(index)) if shift else (0.0, 0.0)
        gradient = 50 + 0.02 * np.indices(shape)[1]
        image = gradient + rng.normal(0, 1.0, shape)
        for x, y, amplitude in stars:
            # A registered coordinate is pixel + shift, so the pixel holds the star at coordinate - shift.
            image += gaussian(shape, x - shift_yx[1], y - shift_yx[0], amplitude)
        mx = mover[0][0] + mover[1][0] * hour
        my = mover[0][1] + mover[1][1] * hour
        covered = 5 <= mx < SIDE - 5 and 5 <= my < SIDE - 5
        if covered:
            image += gaussian(
                shape, mx - shift_yx[1], my - shift_yx[0], mover_amplitude
            )
        if block:
            image[block] = np.nan
        flags = np.zeros(shape, dtype=bool)
        known = []
        if covered:
            if flagged_path:
                flags[int(my) - 2 : int(my) + 3, int(mx) - 2 : int(mx) + 3] = True
            ra, dec = wcs.all_pix2world(mx + 0.2, my - 0.1, 0)
            if names:
                known.append(
                    {
                        "name": "Test Asteroid",
                        "ra": float(ra),
                        "dec": float(dec),
                        "x": mx,
                        "y": my,
                        "vmag": 12.0,
                        "covered": True,
                    }
                )
        frames.append(
            FrameData(
                id=f"frame-{index}",
                observed_at=START + timedelta(hours=float(hour)),
                image=image.astype(np.float32),
                wcs=wcs,
                shift=shift_yx,
                wavelength=np.full(shape, 1.0 + 0.01 * index, dtype=np.float32),
                bandwidth=np.full(shape, 0.02, dtype=np.float32),
                retained_flags=flags,
                known_objects=known,
            )
        )
    return frames


class DetectionTests(unittest.TestCase):
    def test_background_follows_a_gradient(self):
        frame = scene()[0]
        background, noise = background_noise(frame.image)
        self.assertLess(background[100, 5], background[100, 195])
        self.assertAlmostEqual(float(np.median(noise)), 1.0, delta=0.25)

    def test_stars_and_psf_are_measured(self):
        result = detect_frame(scene()[0])
        self.assertGreaterEqual(len(result.detections), 35)
        self.assertGreater(result.fwhm_pixels, 0.8)
        self.assertIsNotNone(result.psf_stamp)
        self.assertAlmostEqual(
            float(np.median([d.compactness for d in result.detections])), 1.0, delta=0.3
        )

    def test_overflow_overlap_inflates_uncertainty(self):
        frame = scene(flagged_path=True)[0]
        flagged = [d for d in detect_frame(frame).detections if d.flag_fraction > 0]
        clean = [d for d in detect_frame(scene()[0]).detections if d.flag_fraction == 0]
        self.assertTrue(flagged)
        self.assertLess(
            np.median([d.sigma_pixels for d in clean]),
            np.median([d.sigma_pixels for d in flagged]) + 1,
        )


class LinkingTests(unittest.TestCase):
    def test_final_refinement_rejects_too_few_remaining_detections(self):
        from track_association import _refine

        index = {
            frame: (
                np.array([frame, frame + 3, frame + 6]),
                np.array([[0.0, 0.0], [10.0, 0.0], [20.0, 0.0]]),
                np.ones(3),
            )
            for frame in range(3)
        }
        for final in (
            [(100.0, 0.0, 0.0)] * 3,
            [(20.0, 0.0, 0.0)] * 2 + [(100.0, 0.0, 0.0)],
        ):
            with (
                self.subTest(final=final),
                patch("track_association._group_fit", return_value={}),
                patch(
                    "track_association.predict",
                    side_effect=[(10.0, 0.0, 0.0)] * 3 + [(20.0, 0.0, 0.0)] * 3 + final,
                ),
            ):
                self.assertIsNone(_refine([], index, np.arange(3.0), (0, 1, 2)))

    def test_accumulated_slow_mover_survives_registration_and_linking(self):
        result = detect(
            scene(hours=tuple(range(10)), mover=((20.0, 100.0), (0.26, 0.0))),
            REGION,
            "grid",
            ranker="robust",
        )
        mover = next(
            candidate
            for candidate in result["candidates"]
            if candidate["evidence"]["known_match"]["name"] == "Test Asteroid"
        )
        self.assertEqual(mover["detection_count"], 10)
        self.assertGreater(mover["motion_significance"], 3)

    def setUp(self):
        self.frames = scene()
        self.result = detect(self.frames, REGION, "grid", ranker="robust")

    def test_stars_are_stationary_and_mover_is_one_track(self):
        linked: Linked = self.result["linked"]
        moving = [t for t in linked.tracks if not t.stationary]
        stationary = [t for t in linked.tracks if t.stationary]
        self.assertGreaterEqual(len(stationary), 30)
        best = max(moving, key=lambda t: len(t.members))
        self.assertGreaterEqual(len(best.members), 9)
        # +x is toward decreasing RA, so 3 px/hr in x is westward: negative east velocity.
        self.assertAlmostEqual(best.fit["vx"], -3.0 * SCALE, delta=0.5)
        self.assertAlmostEqual(best.fit["vy"], 0.5 * SCALE, delta=0.5)
        self.assertLessEqual(best.fit["chi2_dof"], 3.0)

    def test_registration_shift_does_not_look_like_motion(self):
        linked: Linked = self.result["linked"]
        speeds = [t.fit["speed"] for t in linked.tracks if t.stationary]
        self.assertLess(float(np.median(speeds)), 0.5)

    def test_chance_links_are_rare(self):
        moving = [t for t in self.result["linked"].tracks if not t.stationary]
        self.assertLessEqual(len(moving), 3)

    def test_mover_is_matched_to_its_known_object(self):
        top = self.result["candidates"][0]
        self.assertEqual(top["status"], "known_object_match")
        self.assertEqual(top["evidence"]["known_match"]["name"], "Test Asteroid")
        self.assertLess(top["evidence"]["known_match"]["median_offset_arcsec"], 6.2)
        self.assertEqual(
            top["priority"], "high"
        )  # clean, 12 detections, and the ranker's top track
        names = {rule["rule"] for rule in top["evidence"]["validation"]}
        self.assertIn("common_motion", names)

    def test_unnamed_mover_is_eligible_for_review(self):
        result = detect(scene(names=False), REGION, "grid", ranker="robust")
        self.assertEqual(result["candidates"][0]["status"], "eligible_for_review")

    def test_uneven_timestamps_and_masked_region(self):
        frames = scene(
            hours=(0, 1, 5, 6, 14, 15, 16, 30),
            block=(slice(0, 40), slice(0, 200)),
        )
        result = detect(frames, REGION, "grid", ranker="robust")
        best = max(
            (t for t in result["linked"].tracks if not t.stationary),
            key=lambda t: len(t.members),
        )
        self.assertGreaterEqual(len(best.members), 5)

    def test_single_frame_artifact_is_not_a_track(self):
        frames = scene(mover_amplitude=0.0)
        frames[4].image[60, 60] += 400  # a cosmic-ray-like spike in one frame
        result = detect(frames, REGION, "grid", ranker="robust")
        raw = [
            d
            for d in result["results"][4].detections
            if np.hypot(d.x - 60, d.y - 60) < 2
        ]
        self.assertTrue(raw)
        self.assertTrue(all(not d.centroid_valid for d in raw))
        self.assertFalse(
            any(
                d.frame == 4 and np.hypot(d.x - 60, d.y - 60) < 2
                for d in result["linked"].detections
            )
        )

    def test_flagged_path_is_an_artifact_suspect(self):
        result = detect(scene(flagged_path=True), REGION, "grid", ranker="robust")
        mover = next(
            candidate
            for candidate in result["candidates"]
            if candidate["evidence"]["known_match"]["name"] == "Test Asteroid"
        )
        self.assertEqual(mover["status"], "artifact_suspect")
        self.assertIn(
            "touch OVERFLOW",
            next(
                r
                for r in mover["evidence"]["validation"]
                if r["rule"] == "artifact_screening"
            )["detail"],
        )

    def test_candidate_key_is_stable_across_reruns(self):
        again = detect(self.frames, REGION, "grid", ranker="robust")
        self.assertEqual(
            [c["candidate_key"] for c in self.result["candidates"]],
            [c["candidate_key"] for c in again["candidates"]],
        )

    def test_fixed_radius_ablation_runs(self):
        detections = [r.detections for r in self.result["results"]]
        variant = detect(
            self.frames,
            REGION,
            "grid",
            ranker="robust",
            detections=detections,
            strategy="fixed",
        )
        self.assertIn("moving_tracks", variant["summary"])


class RulesAndRankingTests(unittest.TestCase):
    def test_slow_motion_is_neither_stationary_nor_lost_by_short_seeds(self):
        times = np.arange(10.0)
        detections = [
            Detection(
                frame=i,
                x=float(i),
                y=0,
                snr=20,
                peak=20,
                flux=20,
                compactness=1,
                flag_fraction=0,
                edge_distance=10,
                valid_fraction=1,
                wavelength_um=1,
                bandwidth_um=0.02,
                sigma_pixels=1 / SCALE,
                east=float(i),
                north=0,
                sigma_arcsec=1,
            )
            for i in range(10)
        ]
        coverage = MagicMock()
        coverage.count.side_effect = lambda east, north: np.full(len(east), 10)
        fit = fit_track(times, times, np.zeros(10), np.ones(10))
        self.assertGreater(fit["motion_significance"], 9)
        self.assertEqual(stationary_groups(detections, coverage, times), [])
        tracks, seeds, _ = link_tracks(detections, list(range(10)), times)
        self.assertGreater(seeds, 0)
        self.assertTrue(any(len(track.members) == 10 for track in tracks))

    def test_empty_cluster_result_returns_no_tracks(self):
        import track_association

        detections = [
            Detection(
                frame=i,
                x=float(i),
                y=0,
                snr=20,
                peak=20,
                flux=20,
                compactness=1,
                flag_fraction=0,
                edge_distance=10,
                valid_fraction=1,
                wavelength_um=1,
                bandwidth_um=0.02,
                sigma_pixels=1 / SCALE,
                east=float(i),
                north=0,
                sigma_arcsec=1,
            )
            for i in range(3)
        ]
        with (
            patch.object(
                track_association,
                "_seed_pairs",
                return_value=(np.array([0, 1]), np.array([1, 2]), True),
            ),
            patch.object(
                track_association,
                "_cluster_seeds",
                return_value=(np.array([], dtype=int), np.array([], dtype=int)),
            ),
        ):
            tracks, seeds, fallback = link_tracks(
                detections, list(range(3)), np.arange(3.0)
            )
        self.assertEqual(tracks, [])
        self.assertEqual(seeds, 2)
        self.assertTrue(fallback)

    def test_seed_limit_applies_before_allocating_all_pairs(self):
        import track_association

        detections = [
            Detection(
                frame=i,
                x=float(i),
                y=0,
                snr=20,
                peak=20,
                flux=20,
                compactness=1,
                flag_fraction=0,
                edge_distance=10,
                valid_fraction=1,
                wavelength_um=1,
                bandwidth_um=0.02,
                sigma_pixels=0.01 / SCALE,
                east=float(i),
                north=0,
                sigma_arcsec=0.01,
            )
            for i in range(10)
        ]
        with patch.object(track_association, "LINK_SEED_LIMIT", 5):
            first, second, limited = track_association._seed_pairs(
                detections, list(range(10)), np.arange(10.0), 300
            )
        self.assertEqual(len(first), 5)
        self.assertEqual(len(second), 5)
        self.assertTrue(limited)

    def test_tangent_plane_near_ra_wrap(self):
        plane = TangentPlane(0.0001, 0.0)
        east, north = plane.to_offsets(np.array([359.9999]), np.array([0.0]))
        self.assertAlmostEqual(float(east[0]), -0.0002 * 3600, delta=0.01)
        self.assertAlmostEqual(float(north[0]), 0.0, delta=0.01)
        ra, _dec = plane.to_sky(east, north)
        self.assertAlmostEqual(float(ra[0]), 359.9999, places=6)

    def test_tangent_plane_at_high_declination(self):
        plane = TangentPlane(270.0, 85.0)
        east, _ = plane.to_offsets(np.array([270.1]), np.array([85.0]))
        self.assertAlmostEqual(
            float(east[0]), 0.1 * np.cos(np.radians(85)) * 3600, delta=0.5
        )

    def test_fit_track_recovers_velocity(self):
        t = np.arange(6.0)
        fit = fit_track(t, 2 * t + 5, -t, np.full(6, 0.5))
        self.assertAlmostEqual(fit["vx"], 2.0)
        self.assertAlmostEqual(fit["vy"], -1.0)
        self.assertLess(fit["chi2_dof"], 1e-6)

    def test_common_motion_flags_shared_velocity(self):
        def track(vx, vy):
            return Track(
                [0, 1, 2],
                False,
                {"vx": vx, "vy": vy, "sigma_v": 0.05, "motion_significance": 20.0},
            )

        tracks = [track(5.0, 1.0) for _ in range(6)] + [track(-30.0, 8.0)]
        linked = Linked([], np.zeros(1), tracks, np.zeros(1), np.zeros((1, 2)), SCALE)
        flagged = common_motion(linked, list(range(len(tracks))))
        self.assertEqual(flagged, set(range(6)))

    def test_status_order(self):
        def rules(**failures):
            names = [
                "valid_coverage",
                "detection_count",
                "motion_significance",
                "motion_consistency",
                "centroid_quality",
                "search_significance",
                "stationary_counterparts",
                "wavelength_compatibility",
                "artifact_screening",
                "common_motion",
                "known_object_match",
            ]
            return [{"rule": n, "passed": failures.get(n, True)} for n in names]

        self.assertEqual(decide(rules(known_object_match=False)), "eligible_for_review")
        self.assertEqual(decide(rules()), "known_object_match")
        self.assertEqual(decide(rules(artifact_screening=False)), "artifact_suspect")
        self.assertEqual(
            decide(rules(stationary_counterparts=False)), "artifact_suspect"
        )
        self.assertEqual(
            decide(rules(artifact_screening=False, motion_consistency=False)),
            "insufficient_evidence",
        )

    def test_candidate_key_changes_with_velocity(self):
        a = candidate_key("r", "g", 10.0, 10.0, 5.0, 0.0, SCALE)
        b = candidate_key("r", "g", 10.0, 10.0, 50.0, 0.0, SCALE)
        self.assertNotEqual(a, b)
        self.assertEqual(a, candidate_key("r", "g", 10.5, 10.5, 5.5, 0.1, SCALE))

    def test_rankers_survive_tiny_populations(self):
        base = dict.fromkeys(FEATURES, 1.0)
        for count in (1, 2, 5):
            scores = score_rankers([base for _ in range(count)])
            self.assertEqual({len(v) for v in scores.values()}, {count})

    def test_explanations_name_the_largest_deviations(self):
        rows = [dict.fromkeys(FEATURES, 1.0) for _ in range(30)]
        rows[0] = {**rows[0], "motion_significance": 400.0}
        self.assertTrue(
            any("σ beyond position error" in text for text in explain(rows)[0])
        )


class EvaluationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.frames = scene()
        cls.report = evaluate(cls.frames, REGION, "grid", "robust")

    def test_known_object_is_recovered_with_small_offset(self):
        known = self.report["known_objects"]
        self.assertTrue(known["objects"][0]["recovered"])
        self.assertGreaterEqual(known["objects"][0]["linked_frames"], 9)
        self.assertLess(known["objects"][0]["median_offset_arcsec"], SCALE)
        self.assertEqual(
            known["recall_by_magnitude"]["V12-13"], {"recovered": 1, "total": 1}
        )

    def test_rankers_and_ablations_are_reported(self):
        rankers = self.report["rankers"]
        self.assertEqual(
            set(rankers["rankers"]), {"motion", "robust", "iforest", "lof"}
        )
        self.assertIn("motion~robust", rankers["jaccard"])
        self.assertEqual(
            set(self.report["ablations"]),
            {"gated", "fixed_radius", "no_stationary_removal"},
        )
        self.assertEqual(self.report["ablations"]["gated"]["known_recovered"], 1)

    def test_injection_curve_has_cells_and_a_fifty_percent_point(self):
        outcome = detect(self.frames, REGION, "grid", ranker="robust")
        curve = completeness(self.frames, outcome["results"], REGION, trials=1)
        self.assertTrue(curve["cells"])
        strong = curve["cells"].get("snr=30|rate=10")
        if strong:
            self.assertEqual(strong["total"], 1)
        self.assertEqual(
            fifty_percent(
                {
                    "snr=5|rate=2": {"completeness": 0.6},
                    "snr=3|rate=2": {"completeness": 0.1},
                }
            )["2"],
            5.0,
        )


class RegionDetectionTests(unittest.TestCase):
    """The request-scoped runner: frames come from an inventory, results always carry a reason."""

    def run_region(
        self, frames, predict=None, limit=None, deadline=None, search=True, storage=None
    ):
        import detect_candidates

        products = [
            {
                "source_id": frame.id,
                "processing_version": "v1",
                "revision": [1],
                "observed_at": frame.observed_at,
            }
            for frame in frames
        ]
        ids = [
            detect_candidates.revision_id("version", frame.id, "v1") for frame in frames
        ]
        by_id = dict(zip(ids, frames, strict=True))

        def read(product, _region, _version, _directory, _cache):
            identity = product["id"]
            frame = by_id[identity]
            self.known[identity] = frame.known_objects
            frame.id, frame.known_objects, frame.known_checked = identity, [], False
            return frame

        self.known = {}
        self.lookups = 0

        def answer(_header, _region, _timeout):
            identity = ids[self.lookups]
            self.lookups += 1
            return {"objects": [dict(item) for item in self.known[identity]]}

        patches = [
            patch.object(detect_candidates, "prepare_frame", read),
        ]
        if limit:
            patches.append(
                patch.object(detect_candidates, "DETECTION_MAX_FRAMES", limit)
            )
        if deadline is not None:
            patches.append(
                patch.object(detect_candidates, "DETECTION_TIME_LIMIT", deadline)
            )
        atlas = {**REGION, "request_id": "request", "end": START + timedelta(days=2)}
        with tempfile.TemporaryDirectory() as directory:
            for item in patches:
                item.start()
            try:
                return detect_candidates.detect_region(
                    atlas,
                    "version",
                    products,
                    Path(directory),
                    None,
                    predict or answer,
                    search=search,
                    storage=storage,
                    previews=False,
                )
            finally:
                for item in patches:
                    item.stop()

    def test_preview_only_pass_never_extracts_sources_or_links_candidates(self):
        with patch("detect_candidates.detect_frame") as extract:
            result = self.run_region(scene(), search=False)
        extract.assert_not_called()
        self.assertEqual(result["run"]["summary"]["purpose"], "previews")
        self.assertEqual(result["run"]["summary"]["reason"], "on_demand")
        self.assertEqual(result["candidates"], [])

    def test_slow_linking_cannot_consume_catalog_and_cutout_allowances(self):
        import detect_candidates

        clock = [100.0]
        original = detect_candidates.detect

        def slow(*args, **kwargs):
            result = original(*args, **kwargs)
            clock[0] += 900
            return result

        with (
            patch("detect_candidates.time.monotonic", side_effect=lambda: clock[0]),
            patch("detect_candidates.detect", side_effect=slow),
            patch("candidate_cutouts.write_cutouts") as images,
            patch("publish.asset_prefix", return_value="regions/test/" + "a" * 24),
        ):
            result = self.run_region(scene(), storage=object())
        self.assertGreater(result["run"]["summary"]["known_lookup"]["completed"], 0)
        self.assertGreaterEqual(images.call_args.args[6], clock[0] + 150)

    def test_masked_frames_do_not_count_as_usable_detection_exposures(self):
        frames = scene(hours=(0, 1, 2))
        frames[0].image[:] = np.nan
        result = self.run_region(frames)
        self.assertEqual(result["run"]["frame_count"], 2)
        self.assertEqual(result["run"]["summary"]["reason"], "too_few_frames")

    def test_complete_run_matches_the_known_object_through_the_lookup(self):
        result = self.run_region(scene())
        self.assertEqual(result["run"]["status"], "complete")
        self.assertEqual(result["run"]["frame_count"], 12)
        self.assertEqual(result["run"]["summary"]["known_lookup"]["status"], "complete")
        top = result["candidates"][0]
        self.assertEqual(top["status"], "known_object_match")
        self.assertEqual(top["evidence"]["known_match"]["check"], "matched")
        self.assertEqual(top["evidence"]["known_match"]["name"], "Test Asteroid")
        point = top["evidence"]["fit"]["path"][0]
        self.assertTrue({"ra", "dec", "t"} <= point.keys())

    def test_unanswered_lookup_is_not_a_no_match(self):
        def offline(*_):
            raise ConnectionError("offline")

        result = self.run_region(scene(), predict=offline)
        self.assertEqual(result["run"]["status"], "complete")
        self.assertEqual(
            result["run"]["summary"]["known_lookup"]["status"], "unavailable"
        )
        top = result["candidates"][0]
        self.assertEqual(top["status"], "eligible_for_review")
        self.assertEqual(top["evidence"]["known_match"]["check"], "not_completed")
        self.assertIsNone(top["evidence"]["known_match"]["name"])
        self.assertIn(
            "known-object check not completed", top["evidence"]["soft_warnings"]
        )

    def test_answered_lookup_without_objects_is_a_no_match(self):
        result = self.run_region(scene(names=False))
        top = result["candidates"][0]
        self.assertEqual(top["status"], "eligible_for_review")
        self.assertEqual(top["evidence"]["known_match"]["check"], "no_match")

    def test_too_few_frames_is_a_reported_skip(self):
        result = self.run_region(scene(hours=(0, 3)))
        self.assertEqual(result["run"]["status"], "skipped")
        self.assertEqual(result["run"]["summary"]["reason"], "too_few_frames")
        self.assertEqual(result["run"]["summary"]["frames_available"], 2)
        self.assertEqual(result["candidates"], [])

    def test_frame_limit_is_reported_as_incomplete(self):
        result = self.run_region(scene(), limit=8)
        self.assertEqual(result["run"]["status"], "incomplete")
        self.assertEqual(result["run"]["summary"]["reason"], "frame_limit")
        self.assertEqual(result["run"]["summary"]["frames_used"], 8)
        self.assertEqual(result["run"]["summary"]["frames_available"], 12)
        self.assertIn("8 of 12", result["run"]["summary"]["message"])

    def test_time_limit_is_a_reported_skip(self):
        result = self.run_region(scene(), deadline=0)
        self.assertEqual(result["run"]["status"], "skipped")
        self.assertEqual(result["run"]["summary"]["reason"], "time_limit")
        self.assertEqual(result["candidates"], [])

    def test_errors_become_a_failed_run_and_lost_leases_propagate(self):
        import detect_candidates
        from region_budget import LeaseLost

        with patch.object(detect_candidates, "detect", side_effect=ValueError("boom")):
            result = self.run_region(scene())
        self.assertEqual(result["run"]["status"], "failed")
        self.assertIn("ValueError", result["run"]["summary"]["message"])
        with (
            patch.object(detect_candidates, "detect", side_effect=LeaseLost("gone")),
            self.assertRaises(LeaseLost),
        ):
            self.run_region(scene())

    def test_seed_limited_results_are_explicitly_incomplete(self):
        import track_association

        with patch.object(track_association, "LINK_SEED_LIMIT", 1):
            result = self.run_region(scene())
        self.assertEqual(result["run"]["status"], "incomplete")
        self.assertEqual(result["run"]["summary"]["reason"], "seed_limit")

    def test_jpl_total_timeout_does_not_wait_for_a_blocked_read(self):
        from threading import Event

        import known_objects
        import requests

        release = Event()
        started = time.monotonic()
        with patch.object(
            known_objects, "fetch_json", side_effect=lambda *_: release.wait(2)
        ):
            try:
                with self.assertRaises(requests.Timeout):
                    known_objects.request_json({}, read_timeout=0.03)
                self.assertLess(time.monotonic() - started, 1)
            finally:
                release.set()

    def test_lookup_summary_is_partial_when_a_track_exceeds_the_plan_limit(self):
        from detect_candidates import known_object_lookup

        frames = scene()
        for frame in frames:
            frame.known_checked = False
        candidates = [
            {
                "status": "eligible_for_review",
                "evidence": {
                    "detections": [{"observation_id": frame.id} for frame in members]
                },
            }
            for members in (frames[:3], frames)
        ]
        with patch("detect_candidates.KNOWN_LOOKUP_MAX_FRAMES", 3):
            result = known_object_lookup(
                REGION,
                frames,
                candidates,
                time.monotonic() + 10,
                lambda *_: {"objects": []},
            )
        self.assertEqual(result["completed"], 3)
        self.assertEqual(result["status"], "partial")

    def test_jpl_retries_share_one_deadline(self):
        import known_objects
        import requests

        clock = [0.0]
        attempts = []

        def request(*_, **kwargs):
            attempts.append(kwargs["timeout"])
            clock[0] += kwargs["timeout"][1]
            raise requests.Timeout("slow")

        with (
            patch.object(known_objects.time, "monotonic", side_effect=lambda: clock[0]),
            patch.object(
                known_objects.time,
                "sleep",
                side_effect=lambda seconds: clock.__setitem__(0, clock[0] + seconds),
            ),
            patch.object(known_objects.requests, "get", side_effect=request),
            self.assertRaises(requests.Timeout),
        ):
            known_objects.fetch_json({}, 80)
        self.assertEqual(len(attempts), 1)
        self.assertEqual(clock[0], 80)

    def test_detection_timeout_kills_computation_and_keeps_publication_reserve(self):
        import subprocess

        import worker

        quota = MagicMock(
            request_id="request",
            token="token",
            deadline=time.monotonic() + 200,
            check=lambda: None,
        )
        real_popen = subprocess.Popen
        children = []

        def launch(_command):
            child = real_popen([sys.executable, "-c", "import time; time.sleep(20)"])
            children.append(child)
            return child

        with (
            tempfile.TemporaryDirectory(dir=Path.cwd() / ".tmp") as directory,
            patch.object(worker, "DETECTION_TIME_LIMIT", 0.05),
            patch.object(worker.subprocess, "Popen", side_effect=launch),
        ):
            result = worker.run_previews(quota, Path(directory), 12)
        self.assertEqual(result["run"]["status"], "skipped")
        self.assertEqual(result["run"]["summary"]["reason"], "time_limit")
        self.assertIsNotNone(children[0].poll())
        self.assertGreater(quota.deadline - time.monotonic(), 120)

    def test_optional_upload_timeout_preserves_completed_checkpoint(self):
        import json
        import subprocess

        import worker

        quota = MagicMock(
            request_id="request",
            token="token",
            deadline=time.monotonic() + 200,
            check=lambda: None,
        )
        outcome = {
            "run": {"status": "complete"},
            "candidates": [{"evidence": {"cutouts": {"available": False}}}],
        }
        real_popen = subprocess.Popen

        def launch(command):
            Path(command[-2]).write_text(json.dumps(outcome))
            return real_popen([sys.executable, "-c", "import time; time.sleep(20)"])

        with (
            tempfile.TemporaryDirectory(dir=Path.cwd() / ".tmp") as directory,
            patch.object(worker, "DETECTION_TIME_LIMIT", 0.05),
            patch.object(worker.subprocess, "Popen", side_effect=launch),
        ):
            result = worker.run_previews(quota, Path(directory), 12)
            self.assertFalse((Path(directory) / "candidate-run.json").exists())
        self.assertEqual(result, outcome)

    def test_assessment_does_not_prepare_or_upload_optional_detection(self):
        import atlas_run

        observed_at = START
        source = {"observed_at": observed_at, "headers": {}, "target": None}
        product = {
            "source_id": "s",
            "processing_version": "v",
            "observed_at": observed_at,
            "source_metadata": {},
            "observation_id": "o",
            "detector": 1,
            "revision": [1],
        }
        arrays = {
            "count": np.ones((2, 2)),
            "image": np.arange(4, dtype=float).reshape(2, 2),
        }
        connection = MagicMock()
        with (
            patch.object(atlas_run, "fetch_cached_fits", return_value=False),
            patch.object(atlas_run, "prepare_source", return_value=source),
            patch.object(atlas_run, "fragment", return_value=arrays),
            patch.object(atlas_run, "write_arrays"),
            patch.object(atlas_run, "upload_file") as upload,
        ):
            atlas_run.assess(
                connection,
                None,
                {
                    "detection": True,
                    "region_id": "00000000-0000-4000-8000-000000000001",
                    "wavelengths": [{"id": "band"}],
                },
                "a" * 24,
                product,
                Path(".tmp"),
                None,
                {"cache_misses": 0, "assessed": 0},
            )
        self.assertEqual(len(upload.call_args_list), 2)
        self.assertFalse(
            any("/detection/" in call.args[2] for call in upload.call_args_list)
        )
        connection.execute.assert_called_once()


class DetectionFrameTests(unittest.TestCase):
    def test_full_band_frame_keeps_the_quality_mask_and_flag_evidence(self):
        from atlas import fragment, prepare_source
        from detection_frames import detection_arrays, prepare_frame
        from fixtures import configuration, make_fits, observation

        region = configuration()["regions"][0]
        with tempfile.TemporaryDirectory() as directory:
            path = make_fits(Path(directory) / "source.fits", region)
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
            with fits.open(path, mode="update", memmap=False) as hdul:
                # Move the narrow band off the field and flag one block as OVERFLOW.
                hdul["WCS-WAVE"].data["VALUES"][0][:, :, 0] += 0.2
                hdul["FLAGS"].data[40:44, 40:44] = 1 << 1
            source = prepare_source(path, region)
            with self.assertRaises(ValueError):
                fragment(source, region["wavelengths"][0])
            arrays = detection_arrays(source)
            self.assertGreater(int(arrays["count"].sum()), 0.9 * arrays["count"].size)
            self.assertTrue(arrays["flagged"].any())
            # The snapshot quality mask still applies: flagged pixels carry no image value.
            self.assertFalse(np.isfinite(arrays["image"][arrays["flagged"] > 0]).any())
            self.assertEqual(arrays["image"].shape, source["shape"])
            with patch(
                "detection_frames.fetch_cached_fits",
                side_effect=lambda _p, dest, *_: dest.write_bytes(path.read_bytes()),
            ):
                frame = prepare_frame(
                    observation(),
                    region,
                    "grid",
                    Path(directory) / "frame",
                    Path(directory) / "cache",
                )
            self.assertFalse(frame.known_checked)
            self.assertEqual(frame.image.shape, source["shape"])
            assert frame.retained_flags is not None
            self.assertTrue(frame.retained_flags.any())


@unittest.skipUnless(os.getenv("ATLAS_INTEGRATION") == "1", "Requires local Postgres")
class CandidateStorageTests(unittest.TestCase):
    def test_run_is_stored_with_its_generation_and_bad_rows_become_a_failed_run(self):
        from uuid import uuid4

        from database import connect, save_candidate_run
        from psycopg.types.json import Jsonb

        result = detect(scene(), REGION, "grid", ranker="robust")
        with connect(os.environ["DATABASE_URL"]) as connection:
            region, request = str(uuid4()), str(uuid4())
            connection.execute(
                "INSERT INTO atlas_regions (id,geometry_hash,geometry) VALUES (%s,%s,'{}')",
                (region, region),
            )
            connection.execute(
                "INSERT INTO atlas_region_requests (id,region_id,request_hash,parameters) VALUES (%s,%s,%s,'{}')",
                (request, region, request),
            )
            try:
                outcomes = {}
                for name, candidates in (
                    ("good", result["candidates"]),
                    ("bad", [dict(result["candidates"][0], status="bogus")]),
                ):
                    generation = str(uuid4())
                    run = {
                        "id": str(uuid4()),
                        "request_id": request,
                        "algorithm_version": "test",
                        "ranker": "robust",
                        "frame_hash": "x",
                        "frame_count": 12,
                        "status": "complete",
                        "summary": result["summary"],
                    }
                    with connection.transaction():
                        connection.execute(
                            "INSERT INTO atlas_region_generations (id,request_id,snapshot_ids,inventory_fingerprint,evidence) VALUES (%s,%s,%s,'x',%s)",
                            (generation, request, Jsonb([]), Jsonb([])),
                        )
                        stored = save_candidate_run(
                            connection, run, candidates, generation
                        )
                    row = connection.execute(
                        """SELECT r.status, r.summary, count(c.id) AS n FROM atlas_candidate_runs r
                           LEFT JOIN atlas_candidates c ON c.run_id=r.id
                           WHERE r.generation_id=%s GROUP BY r.id""",
                        (generation,),
                    ).fetchone()
                    outcomes[name] = (stored, row)
                stored, row = outcomes["good"]
                self.assertEqual(row["status"], "complete")
                self.assertEqual(row["n"], stored)
                self.assertGreater(stored, 0)
                stored, row = outcomes["bad"]
                # The generation committed; the run says why it has no candidates.
                self.assertEqual((stored, row["n"], row["status"]), (0, 0, "failed"))
                self.assertIn("could not be stored", row["summary"]["message"])
            finally:
                connection.execute(
                    "DELETE FROM atlas_candidate_runs WHERE request_id=%s", (request,)
                )
                connection.execute(
                    "DELETE FROM atlas_region_generations WHERE request_id=%s",
                    (request,),
                )
                connection.execute(
                    "DELETE FROM atlas_region_requests WHERE id=%s", (request,)
                )
                connection.execute("DELETE FROM atlas_regions WHERE id=%s", (region,))


if __name__ == "__main__":
    unittest.main()
