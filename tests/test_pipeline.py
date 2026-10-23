import io
import json
import os
import sys
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import MagicMock, call, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import truststore

truststore.inject_into_ssl()

import numpy as np
import requests
from align import Rejected, align_image, make_output_wcs, registration_offset
from astropy import log
from astropy.io import fits
from astropy.io.votable import from_table, writeto
from astropy.io.votable.tree import Info
from astropy.table import Table
from astropy.time import Time
from botocore.exceptions import ClientError, EndpointConnectionError
from config import dataset_id, fingerprint, load_config
from database import connect, existing_ids, group_lock, save_row
from discover import discover, query_window
from fixtures import configuration, make_fits, observation
from inspect_fits import (
    cloud_location,
    crop_fits,
    fetch_fits,
    request_bytes,
    validate_url,
)
from process import prepare, save_aligned
from psycopg.errors import CheckViolation
from publish import (
    download_reference,
    publish_products,
    retry_storage,
    storage_client,
    upload_file,
)
from render_preview import brightness_scale, render_preview
from reproject import reproject_interp
from run import process_group, run
from scipy.ndimage import fourier_shift
from wavelength import spectral_wcs, wavelength_at_position


class PipelineCase(unittest.TestCase):
    def setUp(self):
        (Path.cwd() / ".tmp").mkdir(exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=Path.cwd() / ".tmp")
        self.directory = Path(self.temp.name)
        self.config = configuration()
        self.region = self.config["regions"][0]
        self.wavelength = self.region["wavelengths"][0]

    def tearDown(self):
        self.temp.cleanup()


class PipelineTests(PipelineCase):
    def test_config_validation_and_stable_identity(self):
        template = Path("scripts/config.toml").read_text()
        for before, after in [
            ("ra = 270.0", "ra = 360.0"),
            ("max_products = 100", "max_products = 101"),
            ("max_um = 0.9125", "max_um = 0.93"),
            ("start_date = 2025-08-01", 'start_date = "2025-08-01"'),
        ]:
            path = self.directory / "invalid.toml"
            path.write_text(template.replace(before, after))
            with self.assertRaises(ValueError):
                load_config(path)
        a = dataset_id(self.wavelength["grid_id"], observation())
        self.assertEqual(a, dataset_id(self.wavelength["grid_id"], observation()))
        self.assertNotEqual(
            a,
            dataset_id(self.wavelength["grid_id"], observation(detector="SPHEREx-D2")),
        )
        self.assertNotEqual(
            a, dataset_id(self.wavelength["grid_id"], observation(version=28))
        )
        changed = {**self.region, "size_deg": 0.2}
        self.assertNotEqual(
            self.wavelength["grid_id"],
            fingerprint(
                changed, {k: v for k, v in self.wavelength.items() if k != "grid_id"}
            ),
        )

    def test_native_spectral_wcs_and_alignment(self):
        paths = [
            make_fits(self.directory / f"{i}.fits", self.region, shift=i * 2)
            for i in range(2)
        ]
        prepared = [prepare(path, self.region, self.wavelength) for path in paths]
        self.assertEqual(prepared[0]["image"].shape, (60, 60))
        self.assertAlmostEqual(prepared[0]["metadata"]["wavelength_um"], 0.91, places=4)
        self.assertLess(
            registration_offset(prepared[0]["image"], prepared[1]["image"])["pixels"],
            0.1,
        )
        output = save_aligned(prepared[0], self.directory / "aligned.fits")
        with fits.open(output) as hdul:
            self.assertEqual(
                [h.name for h in hdul],
                ["PRIMARY", "IMAGE", "VALID", "WAVELENGTH", "BANDWIDTH"],
            )
            self.assertEqual(hdul["VALID"].data.shape, (60, 60))
            self.assertEqual(hdul["WAVELENGTH"].header["BUNIT"], "um")

    def test_quality_rejection_and_source_flag(self):
        bad = make_fits(self.directory / "bad.fits", self.region, bad=True)
        with self.assertRaisesRegex(Rejected, "quality-bad"):
            prepare(bad, self.region, self.wavelength)
        source = make_fits(
            self.directory / "source.fits", self.region, source_flag=True
        )
        self.assertEqual(
            prepare(source, self.region, self.wavelength)["metadata"]["quality"][
                "quality_bad_pct"
            ],
            0,
        )
        with fits.open(source, mode="update") as h:
            h["FLAGS"].data[45, 45] = 1
        self.assertLess(
            prepare(source, self.region, self.wavelength)["metadata"]["quality"][
                "valid_fraction"
            ],
            1,
        )
        with fits.open(source, mode="update") as h:
            del h["IMAGE"].header["DATE-OBS"]
        with self.assertRaises(Rejected):
            prepare(source, self.region, self.wavelength)
        combined = make_fits(self.directory / "combined.fits", self.region)
        with fits.open(combined, mode="update") as h:
            h["IMAGE"].data[:5] = np.nan
            h["FLAGS"].data[5:10] = 1
        with self.assertRaisesRegex(Rejected, "Unusable pixels"):
            prepare(combined, self.region, self.wavelength)

    def test_masked_interpolation_preserves_holes_without_spreading_bad_pixels(self):
        wcs, shape = make_output_wcs(self.region)
        shifted = wcs.deepcopy()
        shifted.wcs.crpix += 0.35
        data = np.full(shape, 12.0)
        data[5::5, 5::5] = np.nan
        aligned = align_image(data, wcs, shifted, shape)
        mask, _ = reproject_interp(
            (np.isfinite(data).astype(float), wcs),
            shifted,
            shape_out=shape,
            order="nearest-neighbor",
        )
        np.testing.assert_array_equal(np.isfinite(aligned), mask > 0.5)
        self.assertGreater(np.isfinite(aligned).mean(), 0.9)
        np.testing.assert_allclose(aligned[np.isfinite(aligned)], 12)
        data[20:40, 20:40] = np.nan
        aligned = align_image(data, wcs, shifted, shape)
        self.assertTrue(np.isnan(aligned[21:39, 21:39]).all())
        self.assertTrue(
            np.isnan(align_image(np.full(shape, np.nan), wcs, shifted, shape)).all()
        )
        source = make_fits(self.directory / "isolated-bad.fits", self.region)
        with fits.open(source, mode="update") as hdul:
            hdul["IMAGE"].header["CRPIX1"] += 0.35
            hdul["IMAGE"].header["CRPIX2"] += 0.35
            hdul["FLAGS"].data[5::5, 5::5] = 1
            hdul["IMAGE"].data[5::5, 5::5] = 1e20
        prepared = prepare(source, self.region, self.wavelength)
        self.assertGreater(prepared["metadata"]["quality"]["valid_fraction"], 0.9)
        self.assertLess(np.nanmax(prepared["image"]), 1000)
        self.assertTrue(np.isnan(prepared["image"]).any())
        np.testing.assert_array_equal(
            np.isfinite(prepared["image"]), np.isfinite(prepared["wavelength"])
        )

    def test_spectral_wcs_excludes_celestial_sip_without_warnings_or_header_changes(
        self,
    ):
        source = make_fits(self.directory / "sip.fits", self.region)
        with fits.open(source) as hdul:
            header = hdul["IMAGE"].header
            header.update({"A_ORDER": 2, "B_ORDER": 2, "A_2_0": 0.1, "B_0_2": 0.1})
            original = header.copy()
            with log.log_to_list() as messages:
                spectral = spectral_wcs(header, hdul)
            self.assertIsNone(spectral.sip)
            self.assertFalse(
                any("Inconsistent SIP" in record.message for record in messages)
            )
            self.assertEqual(header, original)
            wavelength, bandwidth = spectral.pixel_to_world(45, 45)
            self.assertAlmostEqual(wavelength.value, 0.91, places=4)
            self.assertAlmostEqual(bandwidth.value, 0.024, places=4)

    def test_subpixel_registration_rejects_shift_and_missing_coverage(self):
        image = prepare(
            make_fits(self.directory / "scene.fits", self.region),
            self.region,
            self.wavelength,
        )["image"]
        shifted = np.fft.ifftn(fourier_shift(np.fft.fftn(image), [0.2, 0.1])).real
        self.assertAlmostEqual(
            registration_offset(image, shifted)["pixels"], np.hypot(0.2, 0.1), places=1
        )
        shifted = np.fft.ifftn(fourier_shift(np.fft.fftn(image), [0.8, 0])).real
        with self.assertRaisesRegex(Rejected, "registration"):
            registration_offset(image, shifted)
        with self.assertRaises(Rejected):
            registration_offset(np.ones_like(image), image)
        missing = image.copy()
        missing[:10] = np.nan
        with self.assertRaisesRegex(Rejected, "coverage"):
            registration_offset(image, missing)

    def test_preview_transparency_orientation_and_stable_brightness(self):
        import matplotlib.image as mpimg

        image = np.array([[0.0, 10.0], [np.nan, 5.0]])
        path = render_preview(image, [0, 10], self.directory)
        pixels = mpimg.imread(path)
        self.assertEqual(pixels[0, 0, 3], 0)
        self.assertEqual(pixels[1, 1, 0], 1)
        self.assertIn("preview-", path.name)
        # A retry in the same work directory re-renders the same content-hashed file.
        self.assertEqual(render_preview(image, [0, 10], self.directory), path)
        other = self.directory / "next"
        other.mkdir()
        second = mpimg.imread(render_preview(image, [0, 10], other))
        np.testing.assert_array_equal(pixels, second)
        self.assertEqual(brightness_scale([np.arange(100.0)]), [0.99, 98.01])

    def test_complete_discovery_and_late_releases(self):
        row = {
            "obs_publisher_did": "id/D1",
            "obs_id": "test",
            "energy_bandpassname": "SPHEREx-D1",
            "access_url": observation()["source_url"],
            "access_format": "image/fits",
            "cloud_access": observation()["source_metadata"]["cloud_access"],
            "t_min": Time(observation()["observed_at"]).mjd,
        }
        region = {
            **self.region,
            "start": datetime(2026, 7, 1, tzinfo=UTC),
            "end": datetime(2026, 8, 1, tzinfo=UTC),
        }
        with patch("discover.query_window", return_value=[row, row]):
            self.assertEqual(len(discover(region, self.wavelength)), 1)
        retry = {
            **row,
            "access_url": row["access_url"].replace("l2b-v27", "l2b_retry-v27"),
            "cloud_access": {
                "aws": {
                    **row["cloud_access"]["aws"],
                    "key": row["cloud_access"]["aws"]["key"].replace(
                        "l2b-v27", "l2b_retry-v27"
                    ),
                }
            },
        }
        with patch("discover.query_window", return_value=[retry]):
            self.assertEqual(
                discover(region, self.wavelength)[0]["processing_version"],
                "l2b_retry-v27-2026-222",
            )
        with patch(
            "discover.query_window",
            return_value=[
                row,
                {
                    **row,
                    "obs_publisher_did": "id/D2",
                    "energy_bandpassname": "SPHEREx-D2",
                },
            ],
        ):
            self.assertEqual(len(discover(region, self.wavelength)), 2)
        with patch(
            "discover.query_window",
            side_effect=[[row], [row, {**row, "obs_publisher_did": "late/D1"}]],
        ):
            self.assertEqual(len(discover(region, self.wavelength)), 1)
            self.assertEqual(len(discover(region, self.wavelength)), 2)

    def test_sia_overflow_error_and_unsplittable_windows(self):
        table = from_table(Table({"obs_id": ["example"]}))
        table.resources[0].infos.append(Info(name="QUERY_STATUS", value="OK"))
        stream = io.BytesIO()
        writeto(table, stream)
        overflow = b'<VOTABLE><RESOURCE><INFO name="QUERY_STATUS" value="OVERFLOW"/></RESOURCE></VOTABLE>'
        start = self.region["start"]
        end = start + timedelta(days=1)
        with patch(
            "discover.request_bytes",
            side_effect=[overflow, stream.getvalue(), stream.getvalue()],
        ) as fetch:
            self.assertEqual(
                len(query_window(self.region, self.wavelength, start, end)), 2
            )
            self.assertEqual(fetch.call_count, 3)
        with (
            patch("discover.request_bytes", return_value=overflow),
            self.assertRaisesRegex(RuntimeError, "overflow"),
        ):
            query_window(
                self.region, self.wavelength, start, start + timedelta(seconds=1)
            )
        with (
            patch(
                "discover.request_bytes",
                return_value=overflow.replace(b"OVERFLOW", b"ERROR"),
            ),
            self.assertRaises(RuntimeError),
        ):
            query_window(self.region, self.wavelength, start, end)

    def test_download_boundary_and_transient_retries(self):
        for url in (
            "http://irsa.ipac.caltech.edu/file",
            "https://example.com/file",
            "https://user:pass@irsa.ipac.caltech.edu/file",
        ):
            with self.assertRaises(ValueError):
                validate_url(url)
        response = MagicMock()
        response.__enter__.return_value = response
        response.status_code = 200
        response.iter_content.return_value = [b"fits"]
        with (
            patch(
                "inspect_fits.requests.get",
                side_effect=[requests.Timeout(), requests.Timeout(), response],
            ) as fetch,
            patch("inspect_fits.time.sleep"),
        ):
            self.assertEqual(request_bytes(observation()["source_url"]), b"fits")
            self.assertEqual(fetch.call_count, 3)
        with (
            patch("inspect_fits.requests.get", return_value=response),
            self.assertRaises(ValueError),
        ):
            request_bytes(observation()["source_url"], limit=2)

    def test_cloud_location_requires_anonymous_archive_bucket_and_matching_product(
        self,
    ):
        product = observation()
        cloud = product["source_metadata"]["cloud_access"]
        uri = cloud_location(json.dumps(cloud), product["source_url"])
        self.assertTrue(uri.startswith("s3://nasa-irsa-spherex/qr3/level2/"))
        for value in (
            None,
            "invalid JSON",
            {},
            {"aws": {**cloud["aws"], "bucket_name": "private"}},
            {"aws": {**cloud["aws"], "key": "qr3/level2/other.fits"}},
            {"aws": {**cloud["aws"], "region": "us-west-2"}},
        ):
            with self.assertRaises(ValueError):
                cloud_location(value, product["source_url"])

    def test_local_cutout_preserves_spatial_sip_spectral_tables_and_other_extensions(
        self,
    ):
        source = make_fits(
            self.directory / "parent.fits", self.region, source_flag=True
        )
        with fits.open(source, mode="update") as h:
            angle = np.deg2rad(30)
            h["IMAGE"].header.update(
                {
                    "PC1_1": np.cos(angle),
                    "PC1_2": -np.sin(angle),
                    "PC2_1": np.sin(angle),
                    "PC2_2": np.cos(angle),
                    "A_ORDER": 2,
                    "B_ORDER": 2,
                    "A_2_0": 1e-5,
                    "B_0_2": 1e-5,
                }
            )
            for name in ("VARIANCE", "ZODI"):
                h.append(
                    fits.ImageHDU(
                        np.ones(h["IMAGE"].shape, dtype=np.float32), name=name
                    )
                )
        cutout = self.directory / "cutout.fits"
        expected = prepare(source, self.region, self.wavelength)
        with fits.open(source) as parent:
            wave = wavelength_at_position(parent, self.region["ra"], self.region["dec"])
            crop_fits(parent, self.region, cutout)
            with fits.open(cutout) as cropped:
                self.assertEqual([h.name for h in parent], [h.name for h in cropped])
                self.assertLess(cropped["IMAGE"].data.size, parent["IMAGE"].data.size)
                self.assertEqual(cropped["VARIANCE"].shape, cropped["IMAGE"].shape)
                np.testing.assert_array_equal(
                    cropped["WCS-WAVE"].data, parent["WCS-WAVE"].data
                )
                np.testing.assert_allclose(
                    wavelength_at_position(
                        cropped, self.region["ra"], self.region["dec"]
                    ),
                    wave,
                )
                self.assertTrue(np.all(cropped["FLAGS"].data == 1 << 21))
        actual = prepare(cutout, self.region, self.wavelength)
        np.testing.assert_allclose(actual["image"], expected["image"], atol=1e-4)
        np.testing.assert_allclose(
            actual["wavelength"], expected["wavelength"], atol=1e-6
        )

    def test_s3_sections_are_anonymous_bounded_and_retried(self):
        source = make_fits(self.directory / "remote.fits", self.region)

        def remote():
            file = source.open("rb")
            file.size = source.stat().st_size
            return file

        filesystem = MagicMock()
        filesystem.open.side_effect = [OSError("temporary network failure"), remote()]
        output = self.directory / "source.fits"
        with (
            patch("inspect_fits.s3fs.S3FileSystem", return_value=filesystem) as factory,
            patch("inspect_fits.time.sleep"),
        ):
            fetch_fits(observation(), output, self.region)
        self.assertEqual(filesystem.open.call_count, 2)
        self.assertTrue(factory.call_args.kwargs["anon"])
        self.assertEqual(
            factory.call_args.kwargs["endpoint_url"],
            "https://s3.us-east-1.amazonaws.com",
        )
        self.assertTrue(output.exists())
        self.assertFalse(output.with_suffix(".fits.part").exists())
        previous = output.read_bytes()
        filesystem.open.reset_mock()
        filesystem.open.side_effect = OSError("S3 unavailable")
        with (
            patch("inspect_fits.s3fs.S3FileSystem", return_value=filesystem),
            patch("inspect_fits.time.sleep"),
            self.assertRaises(OSError),
        ):
            fetch_fits(observation(), output, self.region)
        self.assertEqual(filesystem.open.call_count, 3)
        self.assertEqual(output.read_bytes(), previous)
        filesystem.open.side_effect = lambda *args: remote()
        with (
            patch("inspect_fits.s3fs.S3FileSystem", return_value=filesystem),
            patch("inspect_fits.MAX_FITS_BYTES", 10),
            self.assertRaisesRegex(ValueError, "size limit"),
        ):
            fetch_fits(observation(), self.directory / "oversized.fits", self.region)
        other_band = {**self.region, "wavelengths": [{"min_um": 1.0, "max_um": 1.005}]}
        with (
            patch("inspect_fits.s3fs.S3FileSystem", return_value=filesystem),
            patch("inspect_fits.crop_fits") as crop,
        ):
            with self.assertRaisesRegex(Rejected, "outside the configured groups"):
                fetch_fits(
                    observation(), self.directory / "wrong-band.fits", other_band
                )
            crop.assert_not_called()

    def test_paths_and_upload_before_catalog(self):
        product = observation()
        product["id"] = dataset_id(self.wavelength["grid_id"], product)
        source = self.directory / "source.fits"
        source.write_bytes(b"test")
        client = MagicMock()
        keys = publish_products(client, product, self.wavelength, {"source": source})
        keys.update(aligned="test-aligned", preview="test-preview")
        self.assertEqual(
            keys["source"], f"sky/2026-07-20/{product['id']}/0.910um/source.fits"
        )
        events = []
        make_fits(source, self.region)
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
            patch(
                "run.publish_products",
                side_effect=lambda *args: events.append("upload") or keys,
            ),
            patch(
                "run.save_row", side_effect=lambda *args, **kwargs: events.append("row")
            ),
        ):
            process_group(
                MagicMock(),
                client,
                self.region,
                self.wavelength,
                [product],
                self.directory,
                counts,
            )
        self.assertEqual(events, ["upload", "row"])
        self.assertEqual(counts["published"], 1)
        self.assertEqual(counts["failed"], 0)
        with (
            patch("run.group_lock"),
            patch("run.existing_ids", return_value=set()),
            patch("run.reference_row", return_value=None),
            patch(
                "run.fetch_fits",
                side_effect=lambda _, path, region: make_fits(path, region),
            ),
            patch("run.publish_products", side_effect=RuntimeError("S3 unavailable")),
            patch("run.save_row") as save,
        ):
            process_group(
                MagicMock(),
                client,
                self.region,
                self.wavelength,
                [product],
                self.directory,
                counts,
            )
            save.assert_not_called()

    def test_storage_retries_and_reference_bound(self):
        operation = MagicMock(
            side_effect=[EndpointConnectionError(endpoint_url="test"), None]
        )
        with patch("publish.time.sleep"):
            retry_storage(operation)
        self.assertEqual(operation.call_count, 2)
        body = MagicMock()
        body.__enter__.return_value = body
        body.iter_chunks.return_value = [b"too large"]
        client = MagicMock()
        client.get_object.return_value = {"Body": body}
        with (
            patch("publish.MAX_FITS_BYTES", 2),
            self.assertRaisesRegex(ValueError, "size limit"),
        ):
            download_reference(
                client, "aligned.fits", self.directory / "reference.fits"
            )

    def test_storage_bucket_routing_and_missing_references(self):
        path = self.directory / "source.fits"
        path.write_bytes(b"fits")
        for key, bucket in [
            ("version/source.fits", "atlas"),
            ("sky/date/source.fits", "main"),
        ]:
            client = MagicMock()
            upload_file(client, path, key)
            self.assertEqual(client.put_object.call_args.kwargs["Bucket"], bucket)
            self.assertEqual(client.put_object.call_args.kwargs["Key"], key)
            body = MagicMock()
            body.iter_chunks.return_value = [b"reference"]
            client.get_object.return_value = {"Body": body}
            download_reference(client, key, path)
            client.get_object.assert_called_once_with(Bucket=bucket, Key=key)
            self.assertEqual(path.read_bytes(), b"reference")
            body.close.assert_called_once()

        missing = ClientError(
            {
                "Error": {"Code": "NoSuchKey"},
                "ResponseMetadata": {"HTTPStatusCode": 404},
            },
            "GetObject",
        )
        client = MagicMock()
        client.get_object.side_effect = [missing, {"Body": body}]
        key = "version/fragment.fits"
        with self.assertRaises(ClientError):
            download_reference(client, key, path)
        client.get_object.assert_called_once_with(Bucket="atlas", Key=key)

    def test_atlas_storage_errors_do_not_fall_back(self):
        path = self.directory / "reference.fits"
        for status, attempts in [(403, 1), (500, 3)]:
            with self.subTest(status=status), patch("publish.time.sleep"):
                error = ClientError(
                    {
                        "Error": {"Code": "Failed"},
                        "ResponseMetadata": {"HTTPStatusCode": status},
                    },
                    "GetObject",
                )
                client = MagicMock()
                client.get_object.side_effect = error
                with self.assertRaises(ClientError):
                    download_reference(client, "version/fragment.fits", path)
                self.assertEqual(
                    client.get_object.call_args_list,
                    [call(Bucket="atlas", Key="version/fragment.fits")] * attempts,
                )

    def test_rerun_idempotency_and_budget(self):
        products = [observation(i) for i in range(3)]
        self.config["max_products"] = 1
        with (
            patch("run.discover", return_value=products),
            patch("run.existing_ids", return_value=set()),
            patch("run.process_group") as process,
        ):
            counts = run(self.config, MagicMock(), MagicMock(), self.directory)
            self.assertEqual(counts["deferred"], 2)
            self.assertEqual(
                process.call_args.args[4][0]["observation_id"], "synthetic-0"
            )
        other = self.directory / "again"
        other.mkdir()
        known = {dataset_id(self.wavelength["grid_id"], p) for p in products}
        with (
            patch("run.discover", return_value=products),
            patch("run.existing_ids", return_value=known),
            patch("run.process_group") as process,
        ):
            counts = run(self.config, MagicMock(), MagicMock(), other)
            process.assert_not_called()
            self.assertEqual(counts["skipped"], 3)


@unittest.skipUnless(
    os.environ.get("ATLAS_INTEGRATION") == "1",
    "Set ATLAS_INTEGRATION=1 with local S3Mock/Postgres",
)
class CatalogIntegrationTests(PipelineCase):
    def setUp(self):
        super().setUp()
        from urllib.parse import urlparse

        if urlparse(os.environ["DATABASE_URL"]).hostname not in (
            "127.0.0.1",
            "localhost",
        ) or urlparse(os.environ["AWS_ENDPOINT_URL_S3"]).hostname not in (
            "127.0.0.1",
            "localhost",
        ):
            self.fail("Integration fixtures must use local services")
        self.connection = connect(os.environ["DATABASE_URL"])
        self.connection.execute(
            "CREATE TEMP TABLE atlas_observations (LIKE public.atlas_observations INCLUDING ALL)"
        )
        self.storage = storage_client()
        self.keys = []

    def tearDown(self):
        for key in self.keys:
            self.storage.delete_object(Bucket="main", Key=key)
        self.connection.close()
        super().tearDown()

    def test_publication_retry_reuses_cutout_across_work_directories(self):
        import shutil

        product = observation()
        product["id"] = dataset_id(self.wavelength["grid_id"], product)
        cache = self.directory / "shared-cache"
        counts = dict.fromkeys(
            ("skipped", "rejected", "published", "failed", "deferred"), 0
        )
        first = self.directory / "first-run"
        first.mkdir()
        with (
            patch(
                "run.fetch_fits",
                side_effect=lambda _, path, region: make_fits(path, region),
            ),
            patch(
                "run.publish_products",
                side_effect=RuntimeError("Temporary storage failure"),
            ),
        ):
            process_group(
                self.connection,
                self.storage,
                self.region,
                self.wavelength,
                [product],
                first,
                counts,
                cache,
            )
        self.assertEqual(counts["failed"], 1)
        self.assertEqual(
            existing_ids(self.connection, self.wavelength["grid_id"]), set()
        )
        shutil.rmtree(first)
        second = self.directory / "second-run"
        second.mkdir()
        with patch("run.fetch_fits") as download:
            process_group(
                self.connection,
                self.storage,
                self.region,
                self.wavelength,
                [product],
                second,
                counts,
                cache,
            )
            download.assert_not_called()
        self.assertEqual(counts["published"], 1)
        self.assertEqual(counts["cache_hits"], 1)
        row = self.connection.execute(
            "SELECT * FROM atlas_observations WHERE id = %s", (product["id"],)
        ).fetchone()
        self.keys.extend(
            row[key] for key in ("source_key", "aligned_key", "preview_key")
        )
        for key in self.keys:
            self.assertGreater(
                self.storage.head_object(Bucket="main", Key=key)["ContentLength"], 0
            )
        self.assertEqual(row["metadata"]["quality"]["reference_id"], product["id"])

    def test_catalog_transaction_and_storage_failures(self):
        products = [observation(i) for i in range(2)]
        with (
            patch("run.discover", return_value=products),
            patch(
                "run.fetch_fits",
                side_effect=lambda url, path, region: make_fits(
                    path,
                    region,
                    observation(1 if "synthetic-1" in url["source_url"] else 0)[
                        "observed_at"
                    ],
                ),
            ),
        ):
            counts = run(self.config, self.connection, self.storage, self.directory)
        self.assertEqual(counts["published"], 2)
        rows = self.connection.execute(
            "SELECT * FROM atlas_observations ORDER BY observed_at, id"
        ).fetchall()
        for row in rows:
            self.keys.extend(
                row[k] for k in ("source_key", "aligned_key", "preview_key")
            )
            self.assertEqual(
                self.storage.head_object(Bucket="main", Key=row["preview_key"])[
                    "ContentType"
                ],
                "image/png",
            )
        old = rows[0]
        newer = observation(version=28)
        newer["id"] = dataset_id(self.wavelength["grid_id"], newer)
        failed = self.directory / "failed"
        failed.mkdir()
        counts = dict.fromkeys(
            ("skipped", "rejected", "published", "failed", "deferred"), 0
        )
        with (
            patch(
                "run.fetch_fits",
                side_effect=lambda url, path, region: make_fits(path, region),
            ),
            patch("run.publish_products", side_effect=RuntimeError("storage failure")),
        ):
            process_group(
                self.connection,
                self.storage,
                self.region,
                self.wavelength,
                [newer],
                failed,
                counts,
            )
        self.assertEqual(
            len(existing_ids(self.connection, self.wavelength["grid_id"])), 2
        )
        self.assertEqual(counts["failed"], 1)
        with self.assertRaises(CheckViolation):
            save_row(
                self.connection,
                newer,
                self.region,
                self.wavelength,
                old["metadata"],
                keys={"source": "missing"},
            )
        self.assertEqual(
            self.connection.execute(
                "SELECT count(*) AS n FROM atlas_observations"
            ).fetchone()["n"],
            2,
        )
        incremental = self.directory / "incremental"
        incremental.mkdir()
        with (
            patch("run.discover", return_value=[*products, observation(2)]),
            patch(
                "run.fetch_fits",
                side_effect=lambda url, path, region: make_fits(
                    path, region, observation(2)["observed_at"]
                ),
            ),
        ):
            result = run(self.config, self.connection, self.storage, incremental)
        self.assertEqual(result["skipped"], 2)
        self.assertEqual(result["published"], 1)
        latest = self.connection.execute(
            "SELECT * FROM atlas_observations ORDER BY observed_at DESC LIMIT 1"
        ).fetchone()
        self.keys.extend(
            latest[k] for k in ("source_key", "aligned_key", "preview_key")
        )
        self.assertEqual(
            latest["metadata"]["display_scale"], old["metadata"]["display_scale"]
        )
        self.assertEqual(latest["metadata"]["quality"]["reference_id"], str(old["id"]))
        rejected = self.directory / "rejected"
        rejected.mkdir()
        with patch(
            "run.fetch_fits",
            side_effect=lambda url, path, region: make_fits(path, region, bad=True),
        ):
            process_group(
                self.connection,
                self.storage,
                self.region,
                self.wavelength,
                [newer],
                rejected,
                counts,
            )
        replacement = self.connection.execute(
            "SELECT * FROM atlas_observations WHERE id = %s", (newer["id"],)
        ).fetchone()
        self.assertEqual(replacement["status"], "rejected")
        self.assertIsNone(replacement["preview_key"])
        self.assertEqual(
            self.connection.execute(
                "SELECT status FROM atlas_observations WHERE id = %s", (old["id"],)
            ).fetchone()["status"],
            "published",
        )
        database_failure = observation(version=29)
        database_failure["id"] = dataset_id(
            self.wavelength["grid_id"], database_failure
        )
        database_directory = self.directory / "database-failure"
        database_directory.mkdir()

        def upload_and_track(*args):
            keys = publish_products(*args)
            self.keys.extend(keys.values())
            return keys

        def fail_commit(*args, **kwargs):
            with self.connection.transaction():
                self.connection.execute("SELECT 1 / 0")

        with (
            patch(
                "run.fetch_fits",
                side_effect=lambda url, path, region: make_fits(path, region),
            ),
            patch("run.publish_products", side_effect=upload_and_track),
            patch("run.save_row", side_effect=fail_commit),
        ):
            process_group(
                self.connection,
                self.storage,
                self.region,
                self.wavelength,
                [database_failure],
                database_directory,
                counts,
            )
        self.assertNotIn(
            database_failure["id"],
            existing_ids(self.connection, self.wavelength["grid_id"]),
        )
        self.assertEqual(
            self.connection.execute(
                "SELECT count(*) AS n FROM atlas_observations WHERE status='published'"
            ).fetchone()["n"],
            3,
        )
        with group_lock(self.connection, self.wavelength["grid_id"]):
            other = connect(os.environ["DATABASE_URL"])
            import hashlib

            key = int.from_bytes(
                hashlib.sha256(self.wavelength["grid_id"].encode()).digest()[:8],
                "big",
                signed=True,
            )
            self.assertFalse(
                other.execute(
                    "SELECT pg_try_advisory_lock(%s) AS locked", (key,)
                ).fetchone()["locked"]
            )
            other.close()


if __name__ == "__main__":
    unittest.main()
