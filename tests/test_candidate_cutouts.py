"""Human investigation evidence keeps dates, alignment, spectral context, and holes."""

import sys
import tempfile
import time
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src/backend"))

import numpy as np
from candidate_cutouts import render_cutouts, write_cutouts
from detect_candidates import detect
from region_budget import LeaseLost, WorkLimit
from test_candidates import REGION, gaussian, scene


class CandidateCutoutTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.frames = scene()
        cls.frames[5].image[10:190, :160] = np.nan
        for index, frame in enumerate(cls.frames):
            frame.wavelength_range_um = (1.0 + index * 0.01, 1.01 + index * 0.01)
        cls.result = detect(cls.frames, REGION, "grid", ranker="robust")
        cls.candidate = next(
            c
            for c in cls.result["candidates"]
            if c["evidence"]["known_match"]["name"] == "Test Asteroid"
        )

    def test_exposures_have_dates_common_scale_moving_markers_and_transparent_holes(
        self,
    ):
        image, metadata = render_cutouts(
            self.candidate, self.result["linked"], self.result["context"]
        )
        rows = metadata["frames"]
        self.assertEqual(len(rows), 12)
        self.assertEqual([row["t"] for row in rows], sorted(row["t"] for row in rows))
        self.assertEqual(metadata["scale_arcsec"], 6.2)
        self.assertGreater(abs(rows[-1]["marker_x"] - rows[0]["marker_x"]), 50)
        missing = next(
            i
            for i, row in enumerate(rows)
            if row["observation_id"] == self.frames[5].id
        )
        self.assertEqual(rows[missing]["coverage"], 0)
        self.assertFalse(rows[missing]["detected"])
        self.assertFalse(rows[missing]["target_covered"])
        size = metadata["size"]
        self.assertFalse(
            np.asarray(image)[:, missing * size : (missing + 1) * size, 3].any()
        )
        self.assertNotEqual(rows[0]["wavelength_min_um"], rows[-1]["wavelength_min_um"])

    def test_one_shared_stretch_preserves_exposure_brightness_differences(self):
        originals = [frame.image for frame in self.frames]
        try:
            for index, frame in enumerate(self.frames):
                frame.image = np.full(frame.image.shape, index + 1.0)
            image, metadata = render_cutouts(
                self.candidate, self.result["linked"], self.result["context"]
            )
            pixels = np.asarray(image)
            size = metadata["size"]
            self.assertEqual(int(pixels[size // 2, size // 2, 0]), 0)
            self.assertEqual(int(pixels[size // 2, -size // 2, 0]), 255)
        finally:
            for frame, image in zip(self.frames, originals, strict=True):
                frame.image = image

    def test_fixed_star_stays_aligned_after_registration_corrections(self):
        linked, context = self.result["linked"], self.result["context"]
        originals = [frame.image for frame in self.frames]
        ra, dec = self.frames[0].wcs.all_pix2world(70, 110, 0)
        east, north = context.plane.to_offsets(np.array([ra]), np.array([dec]))
        try:
            for index, frame in enumerate(self.frames):
                ra, dec = context.plane.to_sky(
                    east + linked.frame_offsets_arcsec[index, 0],
                    north + linked.frame_offsets_arcsec[index, 1],
                )
                x, y = frame.wcs.all_world2pix(ra, dec, 0)
                frame.image = gaussian(
                    frame.image.shape,
                    float(x[0]) - frame.shift[1],
                    float(y[0]) - frame.shift[0],
                    100,
                    sigma=1.2,
                )
            image, metadata = render_cutouts(self.candidate, linked, context)
            size = metadata["size"]
            pixels = np.asarray(image)[:, :, 0]
            from scipy.ndimage import center_of_mass

            centers = [
                center_of_mass(pixels[:, i * size : (i + 1) * size] > 128)
                for i in range(len(metadata["frames"]))
            ]
            self.assertLessEqual(np.ptp(np.asarray(centers), axis=0).max(), 1)
        finally:
            for frame, image in zip(self.frames, originals, strict=True):
                frame.image = image

    def test_long_sequences_retain_nondetections_when_sampled(self):
        frames = scene(hours=tuple(range(14)), mover=((30.0, 100.0), (2.0, 0.0)))
        result = detect(frames, REGION, "grid", ranker="robust")
        candidate = next(
            c
            for c in result["candidates"]
            if c["evidence"]["known_match"]["name"] == "Test Asteroid"
        )
        candidate["evidence"]["detections"] = [
            d
            for d in candidate["evidence"]["detections"]
            if d["observation_id"] not in {frames[4].id, frames[9].id}
        ]
        _, metadata = render_cutouts(candidate, result["linked"], result["context"])
        self.assertEqual(metadata["frames_total"], 14)
        self.assertEqual(len(metadata["frames"]), 12)
        for index in (4, 9):
            self.assertTrue(
                any(
                    row["observation_id"] == frames[index].id and not row["detected"]
                    for row in metadata["frames"]
                )
            )

    def test_duplicate_keys_keep_the_first_tracks_image_like_publication(self):
        first = deepcopy(self.candidate)
        duplicate = deepcopy(first)
        with (
            tempfile.TemporaryDirectory(dir=Path.cwd() / ".tmp") as directory,
            patch("candidate_cutouts.render_cutouts", wraps=render_cutouts) as render,
            patch("candidate_cutouts.upload_file") as upload,
        ):
            write_cutouts(
                [first, duplicate],
                self.result["linked"],
                self.result["context"],
                None,
                "0" * 24,
                Path(directory),
                time.monotonic() + 60,
            )
        render.assert_called_once()
        upload.assert_called_once()
        self.assertTrue(first["evidence"]["cutouts"]["available"])
        self.assertFalse(duplicate["evidence"]["cutouts"]["available"])

    def test_optional_upload_failure_keeps_candidates_and_lease_loss_propagates(self):
        result = self.result
        with tempfile.TemporaryDirectory(dir=Path.cwd() / ".tmp") as directory:
            for error in (OSError("offline"), WorkLimit("output_bytes")):
                with patch("candidate_cutouts.upload_file", side_effect=error):
                    write_cutouts(
                        [self.candidate],
                        result["linked"],
                        result["context"],
                        None,
                        "0" * 24,
                        Path(directory),
                        time.monotonic() + 60,
                    )
                self.assertEqual(
                    self.candidate["evidence"]["cutouts"], {"available": False}
                )
            with (
                patch(
                    "candidate_cutouts.upload_file", side_effect=LeaseLost("revoked")
                ),
                self.assertRaises(LeaseLost),
            ):
                write_cutouts(
                    [self.candidate],
                    result["linked"],
                    result["context"],
                    None,
                    "0" * 24,
                    Path(directory),
                    time.monotonic() + 60,
                )


if __name__ == "__main__":
    unittest.main()
