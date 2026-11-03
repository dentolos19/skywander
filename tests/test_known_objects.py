"""Moving-object regions and JPL known small-body predictions."""

import copy
import math
import os
import shutil
import sys
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import truststore

truststore.inject_into_ssl()

import numpy as np
import requests
from align import make_output_wcs
from astropy.io import fits
from config import (
    KNOWN_OBJECT_VMAG_LIMIT,
    MOVING_COVERAGE_MIN,
    dataset_id,
    fingerprint,
    load_config,
)
from fixtures import ROOT, configuration, make_fits, observation
from inspect_fits import crop_fits
from known_objects import (
    PREDICTION_WARNING,
    mark_coverage,
    observation_midpoint,
    observer_state,
    parse_objects,
    predict_known_objects,
    request_json,
    sexagesimal,
)
from moving_objects import (
    MOVING_QUALITY_BAD_MASK,
    RETAINED_FLAGS_WARNING,
    process_moving_group,
)
from process import prepare
from run import combine_counts, main, process_group, report, run
from scipy.ndimage import gaussian_filter, shift

FIELDS = [
    "Object name",
    "Astrometric RA (hh:mm:ss)",
    "Astrometric Dec (dd mm'ss\")",
    'Dist. from center RA (")',
    'Dist. from center Dec (")',
    'Dist. from center Norm (")',
    "Visual magnitude (V)",
    'RA rate ("/h)',
    'Dec rate ("/h)',
]
# SPHEREx stores its long spacecraft-state keywords as HIERARCH cards.
SPACECRAFT = {
    "HIERARCH XYZ_SC_SYSTEM": "GEOCENTER",
    "HIERARCH VXYZ_SC_SYSTEM": "GEOCENTER",
    "X_SC": -5087.327016428546,
    "Y_SC": -4357.017341098107,
    "Z_SC": -2162.901350769803,
    "VX_SC": 1.0098846091098668,
    "VY_SC": 2.323360511797992,
    "VZ_SC": -7.081399065874171,
}


def amphitrite_region():
    config = load_config(
        ROOT / "scripts/config.toml", now=datetime(2026, 10, 20, tzinfo=UTC)
    )
    return next(region for region in config["regions"] if region["id"] == "amphitrite")


def payload(*rows):
    return {
        "signature": {
            "source": "NASA/JPL Small-Body Identification API",
            "version": "1.1",
        },
        "n_second_pass": len(rows),
        "fields_second": FIELDS,
        "data_second_pass": list(rows),
    }


class MovingObjectConfigTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=ROOT / ".tmp")
        self.directory = Path(self.temp.name)
        self.template = (ROOT / "scripts/config.toml").read_text()

    def tearDown(self):
        self.temp.cleanup()

    def load(self, text):
        path = self.directory / "config.toml"
        path.write_text(text)
        return load_config(path, now=datetime(2026, 10, 20, tzinfo=UTC))

    def test_detector_bands_require_a_moving_object_region(self):
        region = amphitrite_region()
        self.assertTrue(region["moving_objects"])
        self.assertEqual(
            (region["wavelengths"][0]["min_um"], region["wavelengths"][0]["max_um"]),
            (0.75, 1.15),
        )
        with self.assertRaisesRegex(ValueError, "at most 0.005"):
            self.load(
                self.template.replace("moving_objects = true", "moving_objects = false")
            )
        with self.assertRaisesRegex(ValueError, "at most 1.5"):
            self.load(self.template.replace("max_um = 1.15", "max_um = 2.4"))
        with self.assertRaisesRegex(ValueError, "boolean"):
            self.load(
                self.template.replace("moving_objects = true", 'moving_objects = "yes"')
            )
        with self.assertRaisesRegex(ValueError, "boolean"):
            self.load(
                self.template.replace("[atlas]\n", "[atlas]\nmoving_objects = true\n")
            )

    def test_moving_object_identity_is_separate_and_legacy_identity_is_unchanged(self):
        region = configuration()["regions"][0]
        wavelength = {
            key: value
            for key, value in region["wavelengths"][0].items()
            if key != "grid_id"
        }
        legacy = fingerprint(region, wavelength)
        self.assertEqual(legacy, region["wavelengths"][0]["grid_id"])
        self.assertEqual(
            legacy, fingerprint({**region, "moving_objects": False}, wavelength)
        )
        moving = fingerprint({**region, "moving_objects": True}, wavelength)
        self.assertNotEqual(legacy, moving)
        with patch("config.KNOWN_OBJECT_VMAG_LIMIT", KNOWN_OBJECT_VMAG_LIMIT + 1):
            self.assertNotEqual(
                moving, fingerprint({**region, "moving_objects": True}, wavelength)
            )


class PredictionTests(unittest.TestCase):
    def setUp(self):
        self.region = amphitrite_region()
        self.wcs, self.shape = make_output_wcs(self.region)
        self.temp = tempfile.TemporaryDirectory(dir=ROOT / ".tmp")
        self.directory = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def test_parse_keeps_grid_objects_in_magnitude_order(self):
        objects = parse_objects(
            payload(
                [
                    "122232 (2000 OW5)",
                    "15:49:23.59",
                    "-27 13'04.0\"",
                    "-739.",
                    "1.E3",
                    "1468.",
                    "18.9",
                    "3.252E+01",
                    "3.315E+01",
                ],
                [
                    "29 Amphitrite (A854 EB)",
                    "15:49:51.77",
                    "-27 34'16.1\"",
                    "-365.",
                    "-4.13",
                    "364.7",
                    "10.9",
                    "1.928E+01",
                    "1.828E+01",
                ],
                [
                    "Far Away",
                    "16:20:00.00",
                    "-27 34'16.1\"",
                    "0",
                    "0",
                    "0",
                    "12.0",
                    "0",
                    "0",
                ],
            ),
            self.wcs,
            self.shape,
        )
        self.assertEqual(
            [item["name"] for item in objects],
            ["29 Amphitrite (A854 EB)", "122232 (2000 OW5)"],
        )
        amphitrite = objects[0]
        self.assertAlmostEqual(amphitrite["ra"], 237.465708, places=5)
        self.assertAlmostEqual(amphitrite["dec"], -27.571139, places=5)
        x, y = (
            float(value)
            for value in self.wcs.all_world2pix(amphitrite["ra"], amphitrite["dec"], 0)
        )
        self.assertAlmostEqual(amphitrite["x"], x, places=1)
        self.assertAlmostEqual(amphitrite["y"], y, places=1)
        # East is left on the output grid, so a western object sits right of center.
        self.assertGreater(amphitrite["x"], (self.shape[1] - 1) / 2)
        self.assertEqual(amphitrite["ra_rate_arcsec_h"], 19.28)

    def test_empty_and_malformed_responses(self):
        self.assertEqual(
            parse_objects(
                {"signature": {"version": "1.1"}, "warning": "no matching records"},
                self.wcs,
                self.shape,
            ),
            [],
        )
        for body in (
            {**payload(), "signature": {"version": "2.0"}},
            {"signature": {"version": "1.1"}},
            {**payload(["A", "15:49:51.77", "-27 34'16.1\""]), "n_second_pass": 2},
            {**payload(["A", "15:49:51.77"]), "fields_second": FIELDS[:2]},
        ):
            with self.subTest(body=body), self.assertRaises(ValueError):
                parse_objects(body, self.wcs, self.shape)

    def test_rates_are_optional_for_geocentric_predictions(self):
        body = payload(
            [
                "29 Amphitrite (A854 EB)",
                "15:49:52",
                "-27 34'15\"",
                "-367.",
                "-3.31",
                "366.7",
                "10.9",
            ]
        )
        body["fields_second"] = FIELDS[:7]
        [item] = parse_objects(body, self.wcs, self.shape)
        self.assertIsNone(item["ra_rate_arcsec_h"])
        self.assertIsNone(item["dec_rate_arcsec_h"])

    def test_observer_state_and_midpoint(self):
        header = fits.Header(
            {
                **SPACECRAFT,
                "DATE-OBS": "2026-08-07T16:11:25.399",
                "DATE-AVG": "2026-08-07T16:12:22.958",
            }
        )
        xobs, observer = observer_state(header)
        self.assertEqual(observer, "spacecraft")
        self.assertEqual(xobs.split(",")[0], "-5087.327016428546")
        self.assertEqual(
            observation_midpoint(header).isoformat(timespec="seconds"),
            "2026-08-07T16:12:22+00:00",
        )
        del header["DATE-AVG"]
        header["XPOSURE"] = 113.5826
        self.assertEqual(
            observation_midpoint(header).isoformat(timespec="seconds"),
            "2026-08-07T16:12:22+00:00",
        )
        header["XYZ_SC_SYSTEM"] = "ECLIPTIC"
        self.assertEqual(observer_state(header), ("0,0,0", "geocenter"))
        self.assertEqual(observer_state(fits.Header()), ("0,0,0", "geocenter"))

    def test_sexagesimal_matches_the_api_format(self):
        self.assertEqual(sexagesimal(237.58, hours=True), "15-50-19.20")
        self.assertEqual(sexagesimal(-27.57, hours=False), "M27-34-12.00")
        self.assertEqual(sexagesimal(66.5607, hours=False), "66-33-38.52")
        self.assertEqual(sexagesimal(-0.2, hours=False), "M00-12-00.00")
        self.assertEqual(sexagesimal(359.999999, hours=True), "00-00-00.00")

    def test_predict_sends_spacecraft_state_and_field(self):
        source = make_fits(self.directory / "source.fits", self.region)
        with fits.open(source, mode="update") as hdul:
            hdul["IMAGE"].header.update(
                {**SPACECRAFT, "DATE-AVG": "2026-08-07T16:12:22.958"}
            )
        body = payload(
            [
                "29 Amphitrite (A854 EB)",
                "15:49:51.77",
                "-27 34'16.1\"",
                "-365.",
                "-4.13",
                "364.7",
                "10.9",
                "19.28",
                "18.28",
            ]
        )
        with patch("known_objects.request_json", return_value=body) as request:
            result = predict_known_objects(source, self.region)
        params = request.call_args.args[0]
        self.assertEqual(params["xobs"].count(","), 5)
        self.assertEqual(params["fov-ra-center"], "15-50-19.20")
        self.assertEqual(params["fov-dec-center"], "M27-34-12.00")
        self.assertEqual(params["two-pass"], "true")
        self.assertEqual(params["vmag-lim"], str(KNOWN_OBJECT_VMAG_LIMIT))
        self.assertAlmostEqual(float(params["obs-time"]), 2461260.175266, places=5)
        self.assertGreater(
            float(params["fov-ra-hwidth"]), float(params["fov-dec-hwidth"])
        )
        self.assertEqual(result["observer"], "spacecraft")
        self.assertEqual(result["source"], "NASA/JPL Small-Body Identification API")
        self.assertEqual(
            [item["name"] for item in result["objects"]], ["29 Amphitrite (A854 EB)"]
        )

    def test_coverage_marks_predictions_on_valid_pixels(self):
        valid = np.zeros((4, 6), dtype=bool)
        valid[1, 4] = True
        objects = [
            {"name": "on", "x": 4.2, "y": 0.6},
            {"name": "off", "x": 1.0, "y": 1.0},
            {"name": "edge", "x": 5.49, "y": -0.5},
        ]
        mark_coverage(objects, valid)
        self.assertEqual([item["covered"] for item in objects], [True, False, False])

    def test_request_retries_transient_failures_and_bounds_responses(self):
        def response(status, content=b"{}"):
            item = MagicMock(status_code=status)
            item.__enter__.return_value = item
            item.iter_content.return_value = [content]
            item.raise_for_status.side_effect = (
                requests.HTTPError(response=item) if status >= 400 else None
            )
            return item

        with (
            patch("known_objects.time.sleep"),
            patch(
                "known_objects.requests.get",
                side_effect=[
                    response(503),
                    requests.ConnectionError(),
                    response(200, b'{"ok": 1}'),
                ],
            ) as get,
        ):
            self.assertEqual(request_json({}), {"ok": 1})
            self.assertEqual(get.call_count, 3)
        with (
            patch("known_objects.requests.get", return_value=response(400)),
            self.assertRaises(requests.HTTPError),
        ):
            request_json({})
        with (
            patch("known_objects.MAX_RESPONSE_BYTES", 2),
            patch("known_objects.requests.get", return_value=response(200, b"{}{}")),
            self.assertRaisesRegex(ValueError, "size limit"),
        ):
            request_json({})


class MovingObjectRunTests(unittest.TestCase):
    def setUp(self):
        (ROOT / ".tmp").mkdir(exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=ROOT / ".tmp")
        self.directory = Path(self.temp.name)
        self.region = configuration()["regions"][0]
        self.region["moving_objects"] = True
        self.wavelength = self.region["wavelengths"][0]
        self.wavelength["grid_id"] = fingerprint(
            self.region,
            {key: value for key, value in self.wavelength.items() if key != "grid_id"},
        )
        self.product = observation()
        self.product["id"] = dataset_id(self.wavelength["grid_id"], self.product)

    def tearDown(self):
        self.temp.cleanup()

    def partial(self, name, offset_deg, size_deg, crpix_error=0.0):
        """Crop one synthetic scene the way a detector edge crops a SPHEREx exposure."""
        scene = make_fits(self.directory / f"{name}-scene.fits", self.region)
        target = {
            **self.region,
            "ra": self.region["ra"]
            + offset_deg / math.cos(math.radians(self.region["dec"])),
            "size_deg": size_deg,
        }
        path = self.directory / f"{name}.fits"
        with fits.open(scene) as hdul:
            crop_fits(hdul, target, path)
        if crpix_error:
            with fits.open(path, mode="update") as hdul:
                hdul["IMAGE"].header["CRPIX1"] += crpix_error
        return path

    def process(self, frames, predict=None, save=None, published=(), root=None):
        """Run the moving-object group with synthetic frames keyed by observation ID."""
        counts = dict.fromkeys(
            ("skipped", "rejected", "published", "failed", "deferred"), 0
        )
        products = []
        for index, name in enumerate(frames):
            product = observation(index)
            product["observation_id"] = name
            product["id"] = dataset_id(self.wavelength["grid_id"], product)
            products.append(product)
        sources = {
            product["observation_id"]: frames[product["observation_id"]]
            for product in products
        }
        saved = []
        with (
            patch("moving_objects.group_lock"),
            patch("moving_objects.existing_ids", return_value=set()),
            patch("moving_objects.reference_row", return_value=root),
            patch("moving_objects.published_frames", return_value=list(published)),
            patch(
                "moving_objects.fetch_fits",
                side_effect=lambda product, path, region: shutil.copyfile(
                    sources[product["observation_id"]], path
                ),
            ),
            patch(
                "moving_objects.predict_known_objects",
                side_effect=predict
                or (lambda path, region: {"source": "test", "objects": []}),
            ),
            patch(
                "moving_objects.publish_products",
                return_value={"source": "s", "aligned": "a", "preview": "p"},
            ) as upload,
            patch(
                "moving_objects.save_row",
                side_effect=save
                or (
                    lambda *args, **kwargs: saved.append(
                        (args[1]["observation_id"], args[4], kwargs)
                    )
                ),
            ),
        ):
            process_moving_group(
                MagicMock(),
                MagicMock(),
                self.region,
                self.wavelength,
                products,
                self.directory,
                counts,
            )
        return counts, upload, saved

    def test_failed_bridge_never_extends_the_reference(self):
        self.region["size_deg"] = 256 / 600
        path = make_fits(self.directory / "bridge-scene.fits", self.region)
        base = prepare(path, self.region, self.wavelength)
        scene = gaussian_filter(np.random.default_rng(42).normal(size=(256, 256)), 1.5)
        images = [scene.copy() for _ in range(3)]
        images[0][:, 140:] = np.nan
        images[1][:, :100] = np.nan
        images[1][:, 210:] = np.nan
        images[2][:, :190] = np.nan
        prepared = []
        for image in images:
            frame = copy.deepcopy(base)
            frame["image"] = image
            frame["metadata"]["quality"]["valid_fraction"] = float(
                np.isfinite(image).mean()
            )
            prepared.append(frame)
        calls = []

        def predict(*_):
            calls.append(True)
            if len(calls) == 2:
                raise TimeoutError("JPL unavailable for bridge")
            return {"objects": []}

        with patch("moving_objects.prepare", side_effect=prepared):
            counts, _, saved = self.process(
                dict.fromkeys(("anchor", "bridge", "dependent"), path), predict=predict
            )
        self.assertEqual(
            (counts["published"], counts["failed"], counts["deferred"]), (1, 1, 1)
        )
        self.assertEqual([name for name, _, _ in saved], ["anchor"])

    def test_predictions_are_saved_with_each_published_frame(self):
        predictions = {
            "source": "test",
            "observer": "spacecraft",
            "objects": [{"name": "29 Amphitrite", "x": 30.0, "y": 30.0}],
        }
        counts, upload, saved = self.process(
            {"full": make_fits(self.directory / "full.fits", self.region)},
            lambda path, region: predictions,
        )
        self.assertEqual(counts["published"], 1)
        upload.assert_called_once()
        metadata = saved[0][1]
        self.assertEqual(metadata["known_objects"], predictions)
        self.assertTrue(metadata["known_objects"]["objects"][0]["covered"])
        self.assertIn(PREDICTION_WARNING, metadata["warnings"])
        self.assertIn(RETAINED_FLAGS_WARNING, metadata["warnings"])
        self.assertEqual(
            metadata["processing"]["common_coverage_min"], MOVING_COVERAGE_MIN
        )
        self.assertEqual(
            metadata["processing"]["quality_bad_mask"], MOVING_QUALITY_BAD_MASK
        )

    def test_overflow_and_outlier_pixels_stay_visible_only_in_moving_frames(self):
        path = make_fits(self.directory / "flagged.fits", self.region)
        with fits.open(path, mode="update", memmap=False) as hdul:
            flags = hdul["FLAGS"].data
            flags[44:47, 44:47] = 1 << 1  # OVERFLOW in a bright core
            flags[30:33, 44:47] = 1 << 19  # OUTLIER, as on a moving source
            flags[44:47, 30:33] = 1  # TRANSIENT cosmic ray
        legacy = prepare(path, self.region, self.wavelength)
        moving = prepare(
            path,
            self.region,
            self.wavelength,
            coverage_min=MOVING_COVERAGE_MIN,
            bad_mask=MOVING_QUALITY_BAD_MASK,
        )
        # The 90-pixel source grid is centered on the 60-pixel output grid.
        for y, x, kept in ((30, 30, True), (16, 30, True), (30, 16, False)):
            with self.subTest(y=y, x=x):
                self.assertFalse(np.isfinite(legacy["image"][y, x]))
                self.assertEqual(bool(np.isfinite(moving["image"][y, x])), kept)

    def test_failed_prediction_publishes_nothing_and_stays_retryable(self):
        save = MagicMock()
        counts, upload, _ = self.process(
            {"full": make_fits(self.directory / "full.fits", self.region)},
            MagicMock(side_effect=requests.ConnectionError()),
            save,
        )
        self.assertEqual((counts["published"], counts["failed"]), (0, 1))
        upload.assert_not_called()
        save.assert_not_called()

    def test_partial_frames_register_against_accepted_coverage(self):
        frames = {
            # East overlaps the widest (west) frame by 7%, so it joins only after the center frame bridges them.
            "east": self.partial("east", 0.03, 0.06),
            "west": self.partial("west", -0.04, 0.08),
            "center": self.partial("center", 0.0, 0.045),
        }
        # East is left on the output grid, so the west frame covers high x values only.
        counts, _, saved = self.process(
            frames,
            lambda path, region: {
                "objects": [
                    {"name": "west", "x": 55.0, "y": 30.0},
                    {"name": "east", "x": 2.0, "y": 30.0},
                ]
            },
        )
        self.assertEqual(
            (counts["published"], counts["rejected"], counts["deferred"]), (3, 0, 0)
        )
        west = {
            item["name"]: item["covered"]
            for item in saved[0][1]["known_objects"]["objects"]
        }
        self.assertEqual(west, {"west": True, "east": False})
        published = {name: metadata for name, metadata, _ in saved}
        self.assertEqual(list(published), ["west", "center", "east"])
        self.assertEqual(published["west"]["quality"]["registration_offset_pixels"], 0)
        for name, metadata in published.items():
            with self.subTest(frame=name):
                quality = metadata["quality"]
                self.assertGreaterEqual(quality["valid_fraction"], MOVING_COVERAGE_MIN)
                self.assertLess(quality["valid_fraction"], 0.9)
                self.assertLess(quality["registration_offset_pixels"], 0.5)
                self.assertEqual(quality["registration_reference"], "anchor-coverage")
                self.assertEqual(
                    quality["reference_id"],
                    published["west"]["quality"]["reference_id"],
                )
                self.assertTrue(
                    any(
                        "uncovered sky is transparent" in warning
                        for warning in metadata["warnings"]
                    )
                )

    def test_frames_without_overlap_wait_and_misregistered_frames_are_rejected(self):
        frames = {
            "west": self.partial("west", -0.04, 0.08),
            "east": self.partial("east", 0.03, 0.06),
            "shifted": self.partial("shifted", -0.02, 0.06, crpix_error=3),
            "sliver": self.partial("sliver", 0.0, 0.03),
        }
        counts, _, saved = self.process(frames)
        self.assertEqual(
            [name for name, _, kwargs in saved if not kwargs.get("rejection")], ["west"]
        )
        rejected = {
            name: kwargs["rejection"]
            for name, _, kwargs in saved
            if kwargs.get("rejection")
        }
        self.assertRegex(rejected["shifted"], "Residual registration")
        self.assertRegex(rejected["sliver"], "below 25%")
        self.assertEqual(
            (counts["published"], counts["rejected"], counts["deferred"]), (1, 2, 1)
        )

    def test_registration_drift_cannot_accumulate_through_a_bridge(self):
        self.region["size_deg"] = 256 / 600
        path = make_fits(self.directory / "scene.fits", self.region)
        base = prepare(path, self.region, self.wavelength)
        scene = gaussian_filter(np.random.default_rng(42).normal(size=(256, 256)), 1.5)
        images = [scene.copy(), shift(scene, (0, 0.4)), shift(scene, (0, 0.8))]
        images[0][:, 132:] = np.nan
        images[1][:, :100] = np.nan
        images[1][:, 210:] = np.nan
        images[2][:, :124] = np.nan
        prepared = []
        for image in images:
            frame = copy.deepcopy(base)
            frame["image"] = image
            frame["metadata"]["quality"]["valid_fraction"] = float(
                np.isfinite(image).mean()
            )
            prepared.append(frame)
        with patch("moving_objects.prepare", side_effect=prepared):
            counts, _, saved = self.process(
                dict.fromkeys(("anchor", "bridge", "drift"), path)
            )
        self.assertEqual((counts["published"], counts["rejected"]), (2, 1))
        rejected = [
            kwargs["rejection"] for _, _, kwargs in saved if kwargs.get("rejection")
        ]
        self.assertRegex(rejected[0], "Residual registration")

        # A rerun must build the same anchor-relative reference from stored frames.
        root = {"id": "anchor", "metadata": {"display_scale": [0, 100]}}
        rows = [
            {"aligned_key": "anchor", "shift": [0, 0]},
            {"aligned_key": "bridge", "shift": [0, -0.3]},
        ]

        def download(_storage, key, destination):
            fits.HDUList(
                [
                    fits.PrimaryHDU(),
                    fits.ImageHDU(images[key == "bridge"], name="IMAGE"),
                ]
            ).writeto(destination)

        with (
            patch("moving_objects.prepare", return_value=prepared[2]),
            patch("moving_objects.download_reference", side_effect=download),
        ):
            counts, _, saved = self.process({"drift": path}, published=rows, root=root)
        self.assertEqual((counts["published"], counts["rejected"]), (0, 1))

    def test_capped_runs_reach_a_bridge_before_retrying_waiting_frames(self):
        frames = {
            "west": self.partial("west", -0.04, 0.08),
            "east": self.partial("east", 0.03, 0.06),
            "center": self.partial("center", 0.0, 0.045),
        }
        products = [observation(index) for index in range(3)]
        for product, name in zip(products, frames):
            product["observation_id"] = name
            product["id"] = dataset_id(self.wavelength["grid_id"], product)
        rows, deferred, uploaded = {}, {}, {}

        def save(_connection, product, _region, _wave, metadata, **keys):
            rows[product["id"]] = {
                "id": product["id"],
                "metadata": copy.deepcopy(metadata),
                "aligned_key": product["id"],
                "shift": metadata["quality"]["registration_shift_pixels"],
            }

        def publish(_storage, product, _wave, paths):
            uploaded[product["id"]] = paths["aligned"].read_bytes()
            return {"source": "s", "aligned": product["id"], "preview": "p"}

        def defer(_connection, _grid, frame_id):
            deferred[frame_id] = len(rows)

        results = []
        with (
            patch("run.discover", return_value=products),
            patch("run.existing_ids", side_effect=lambda *_: set(rows)),
            patch(
                "run.waiting_ids",
                side_effect=lambda *_: {
                    key for key, count in deferred.items() if count >= len(rows)
                },
            ),
            patch("moving_objects.group_lock"),
            patch("moving_objects.existing_ids", side_effect=lambda *_: set(rows)),
            patch(
                "moving_objects.reference_row",
                side_effect=lambda *_: next(iter(rows.values()), None),
            ),
            patch(
                "moving_objects.published_frames",
                side_effect=lambda *_: list(rows.values()),
            ),
            patch(
                "moving_objects.download_reference",
                side_effect=lambda _, key, path: path.write_bytes(uploaded[key]),
            ),
            patch(
                "moving_objects.fetch_fits",
                side_effect=lambda product, path, _: shutil.copyfile(
                    frames[product["observation_id"]], path
                ),
            ),
            patch("moving_objects.predict_known_objects", return_value={"objects": []}),
            patch("moving_objects.publish_products", side_effect=publish),
            patch("moving_objects.save_row", side_effect=save),
            patch("moving_objects.defer_frame", side_effect=defer),
        ):
            for index in range(5):
                directory = self.directory / f"run-{index}"
                directory.mkdir()
                results.append(
                    run(
                        {"regions": [self.region], "max_products": 1},
                        MagicMock(),
                        MagicMock(),
                        directory,
                    )
                )
        self.assertEqual([item["published"] for item in results], [1, 0, 1, 1, 0])
        self.assertEqual(results[1]["waiting"], 1)
        self.assertEqual(len(rows), 3)
        self.assertEqual(results[-1]["deferred"], 0)
        output = self.directory / "output"
        with patch.dict(
            os.environ, {"GITHUB_OUTPUT": str(output), "GITHUB_STEP_SUMMARY": ""}
        ):
            report(results[1], self.directory)
        self.assertEqual(output.read_text(), "catchup=true\n")
        output.unlink()
        with patch.dict(
            os.environ, {"GITHUB_OUTPUT": str(output), "GITHUB_STEP_SUMMARY": ""}
        ):
            report(
                combine_counts(
                    {"failed": 0, "deferred": 0, "published": 0, "rejected": 0},
                    results[1],
                ),
                self.directory,
            )
        self.assertEqual(output.read_text(), "catchup=true\n")

    def test_legacy_regions_do_not_request_predictions(self):
        self.region["moving_objects"] = False
        predict = MagicMock()
        counts = dict.fromkeys(
            ("skipped", "rejected", "published", "failed", "deferred"), 0
        )
        with (
            patch("run.group_lock"),
            patch("run.existing_ids", return_value=set()),
            patch("run.reference_row", return_value=None),
            patch(
                "run.fetch_fits",
                side_effect=lambda _, path, region: make_fits(path, region),
            ),
            patch("moving_objects.predict_known_objects", predict),
            patch(
                "run.publish_products",
                return_value={"source": "s", "aligned": "a", "preview": "p"},
            ),
            patch("run.save_row"),
        ):
            process_group(
                MagicMock(),
                MagicMock(),
                self.region,
                self.wavelength,
                [self.product],
                self.directory,
                counts,
            )
        self.assertEqual(counts["published"], 1)
        predict.assert_not_called()

    def test_run_routes_moving_object_regions(self):
        with (
            patch("run.discover", return_value=[observation()]),
            patch("run.existing_ids", return_value=set()),
            patch("run.process_moving_group") as moving,
            patch("run.process_group") as legacy,
        ):
            run(
                {"max_products": 10, "regions": [self.region]},
                MagicMock(),
                MagicMock(),
                self.directory,
            )
        moving.assert_called_once()
        legacy.assert_not_called()

    def test_default_run_adds_only_moving_object_regions_to_the_atlas(self):
        config = load_config(
            ROOT / "scripts/config.toml", now=datetime(2026, 10, 20, tzinfo=UTC)
        )
        atlas = {
            "failed": 0,
            "deferred": 0,
            "assessed": 0,
            "rejected": 0,
            "published": 0,
            "snapshots_ready": 1,
        }
        frames = {"failed": 0, "deferred": 0, "published": 2, "rejected": 1}
        with (
            patch.dict(
                os.environ,
                {
                    "DATABASE_URL": "postgresql://local/test",
                    "GITHUB_OUTPUT": "",
                    "GITHUB_STEP_SUMMARY": "",
                },
            ),
            patch.object(sys, "argv", ["run.py"]),
            patch("run.load_config", return_value=config),
            patch("run.storage_client"),
            patch("run.connect"),
            patch("run.keep_alive"),
            patch("atlas_run.run_atlas", return_value=atlas),
            patch("run.run", return_value=frames) as frames_run,
            patch("run.report") as summary,
        ):
            self.assertEqual(main(), 0)
        self.assertEqual(
            [region["id"] for region in frames_run.call_args.args[0]["regions"]],
            ["amphitrite"],
        )
        self.assertEqual(summary.call_args.args[0]["frames_published"], 2)

    def test_region_option_processes_only_that_region_without_the_atlas(self):
        config = load_config(
            ROOT / "scripts/config.toml", now=datetime(2026, 10, 20, tzinfo=UTC)
        )
        frames = {"failed": 0, "deferred": 0, "published": 1, "rejected": 0}
        with (
            patch.dict(
                os.environ,
                {
                    "DATABASE_URL": "postgresql://local/test",
                    "GITHUB_OUTPUT": "",
                    "GITHUB_STEP_SUMMARY": "",
                },
            ),
            patch.object(sys, "argv", ["run.py", "--region", "amphitrite"]),
            patch("run.load_config", return_value=config),
            patch("run.storage_client"),
            patch("run.connect"),
            patch("run.keep_alive"),
            patch("atlas_run.run_atlas") as atlas,
            patch("run.run", return_value=frames) as frames_run,
            patch("run.report"),
        ):
            self.assertEqual(main(), 0)
        atlas.assert_not_called()
        self.assertEqual(
            [region["id"] for region in frames_run.call_args.args[0]["regions"]],
            ["amphitrite"],
        )
        with (
            patch.object(sys, "argv", ["run.py", "--region", "missing"]),
            patch("run.load_config", return_value=config),
            patch("sys.stderr"),
            self.assertRaises(SystemExit),
        ):
            main()

    def test_frame_progress_and_failures_drive_catch_up(self):
        atlas = {
            "assessed": 0,
            "rejected": 0,
            "published": 0,
            "deferred": 0,
            "failed": 0,
            "snapshots_ready": 1,
        }
        combined = combine_counts(
            atlas, {"published": 5, "rejected": 0, "deferred": 7, "failed": 0}
        )
        self.assertEqual((combined["deferred"], combined["frames_deferred"]), (7, 7))
        output = self.directory / "output"
        with patch.dict(
            os.environ, {"GITHUB_OUTPUT": str(output), "GITHUB_STEP_SUMMARY": ""}
        ):
            report(combined, self.directory)
            self.assertEqual(output.read_text(), "catchup=true\n")
            output.unlink()
            failed = combine_counts(
                atlas, {"published": 5, "rejected": 0, "deferred": 7, "failed": 1}
            )
            self.assertEqual(failed["failed"], 1)
            report(failed, self.directory)
            self.assertEqual(output.read_text(), "catchup=false\n")


if __name__ == "__main__":
    unittest.main()
