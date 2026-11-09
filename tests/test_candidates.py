"""Candidate detection on synthetic scenes: stars, movers, noise, masks, artifacts and uneven timing."""

import os
import sys
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import numpy as np
from align import make_output_wcs
from anomaly_detection import FEATURES, explain, score_rankers
from candidate_evaluation import completeness, evaluate, fifty_percent
from candidate_validation import candidate_key, common_motion, decide
from detect_candidates import detect
from source_detection import FrameData, background_noise, detect_frame
from track_association import (
    Linked,
    TangentPlane,
    Track,
    fit_track,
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
        moving = [
            t
            for t in detect(frames, REGION, "grid", ranker="robust")["linked"].tracks
            if not t.stationary
        ]
        self.assertEqual(moving, [])

    def test_flagged_path_is_an_artifact_suspect(self):
        result = detect(scene(flagged_path=True), REGION, "grid", ranker="robust")
        self.assertEqual(result["candidates"][0]["status"], "artifact_suspect")
        self.assertIn(
            "touch OVERFLOW",
            next(
                r
                for r in result["candidates"][0]["evidence"]["validation"]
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
                "artifact_screening",
                "common_motion",
                "known_object_match",
            ]
            return [{"rule": n, "passed": failures.get(n, True)} for n in names]

        self.assertEqual(decide(rules(known_object_match=False)), "eligible_for_review")
        self.assertEqual(decide(rules()), "known_object_match")
        self.assertEqual(decide(rules(artifact_screening=False)), "artifact_suspect")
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


@unittest.skipUnless(os.getenv("ATLAS_INTEGRATION") == "1", "Requires local Postgres")
class CandidateStorageTests(unittest.TestCase):
    def test_run_is_atomic_and_reruns_keep_keys(self):
        from uuid import uuid4

        from database import connect, save_candidate_run

        frames = scene()
        grid = f"test-{uuid4().hex[:8]}"
        first = detect(frames, REGION, grid, ranker="robust")
        with connect(os.environ["DATABASE_URL"]) as connection:
            runs = []
            for _ in range(2):
                run = {
                    "id": str(uuid4()),
                    "region_id": "synthetic",
                    "grid_id": grid,
                    "algorithm_version": "test",
                    "ranker": "robust",
                    "frame_hash": "x",
                    "frame_count": len(frames),
                    "summary": first["summary"],
                }
                runs.append(run["id"])
                save_candidate_run(
                    connection,
                    run,
                    detect(frames, REGION, grid, ranker="robust")["candidates"],
                )
            keys = [
                {
                    r["candidate_key"]
                    for r in connection.execute(
                        "SELECT candidate_key FROM atlas_candidates WHERE run_id = %s",
                        (rid,),
                    )
                }
                for rid in runs
            ]
            self.assertEqual(keys[0], keys[1])
            self.assertTrue(keys[0])
            bad = dict(first["candidates"][0], status="bogus")
            before = connection.execute(
                "SELECT count(*) AS n FROM atlas_candidate_runs WHERE grid_id = %s",
                (grid,),
            ).fetchone()["n"]
            with self.assertRaises(Exception):  # noqa: B017
                save_candidate_run(connection, {**run, "id": str(uuid4())}, [bad])
            after = connection.execute(
                "SELECT count(*) AS n FROM atlas_candidate_runs WHERE grid_id = %s",
                (grid,),
            ).fetchone()["n"]
            self.assertEqual(before, after)
            connection.execute(
                "DELETE FROM atlas_candidate_runs WHERE grid_id = %s", (grid,)
            )


if __name__ == "__main__":
    unittest.main()
