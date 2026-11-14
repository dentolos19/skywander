import io
import json
import sys
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import MagicMock, call, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src-worker"))

import truststore

truststore.inject_into_ssl()

import numpy as np
import requests
from align import Rejected
from astropy import log
from astropy.io import fits
from astropy.io.votable import from_table, writeto
from astropy.io.votable.tree import Info
from astropy.table import Table
from astropy.time import Time
from atlas import fragment, prepare_source
from botocore.exceptions import ClientError, EndpointConnectionError
from discover import discover, query_window
from fixtures import configuration, make_fits, observation
from inspect_fits import (
    cloud_location,
    crop_fits,
    fetch_fits,
    request_bytes,
    validate_url,
)
from publish import (
    download_reference,
    retry_storage,
    upload_file,
    upload_tile,
)
from region_budget import WorkLimit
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
        other = observation(1)
        with (
            patch(
                "discover.query_window",
                return_value=[
                    row,
                    {
                        **row,
                        "access_url": other["source_url"],
                        "cloud_access": other["source_metadata"]["cloud_access"],
                    },
                ],
            ),
            self.assertRaisesRegex(ValueError, "Conflicting FITS sources"),
        ):
            discover(region, self.wavelength)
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
        table = from_table(Table({"obs_id": [f"example-{i}" for i in range(114)]}))
        table.resources[0].infos.append(Info(name="QUERY_STATUS", value="OK"))
        stream = io.BytesIO()
        writeto(table, stream)
        overflow = b'<VOTABLE><RESOURCE><INFO name="QUERY_STATUS" value="OVERFLOW"/></RESOURCE></VOTABLE>'
        start = self.region["start"]
        end = start + timedelta(days=1)
        with patch("discover.request_bytes", return_value=stream.getvalue()) as request:
            self.assertEqual(
                len(query_window(self.region, self.wavelength, start, end)), 114
            )
            self.assertEqual(request.call_args.args[1]["MAXREC"], 1_001)
        with (
            patch("discover.request_bytes", return_value=stream.getvalue()),
            self.assertRaises(WorkLimit),
        ):
            query_window(
                {**self.region, "_request_limit": 100}, self.wavelength, start, end
            )
        with (
            patch("discover.request_bytes", return_value=overflow),
            self.assertRaises(WorkLimit),
        ):
            query_window(self.region, self.wavelength, start, end)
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
        dr1_url = product["source_url"].replace("/qr3/", "/dr1/")
        dr1_cloud = {
            "aws": {
                **cloud["aws"],
                "key": cloud["aws"]["key"].replace("qr3/", "dr1/", 1),
            }
        }
        self.assertTrue(
            cloud_location(dr1_cloud, dr1_url).startswith(
                "s3://nasa-irsa-spherex/dr1/level2/"
            )
        )
        with self.assertRaises(ValueError):
            cloud_location(
                {
                    "aws": {
                        **dr1_cloud["aws"],
                        "key": dr1_cloud["aws"]["key"].replace("dr1/", "qr2/", 1),
                    }
                },
                dr1_url.replace("/dr1/", "/qr2/"),
            )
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
                        np.ones(h["IMAGE"].shape, dtype=np.float32),
                        header=fits.Header({"BUNIT": "MJy2 / sr2"})
                        if name == "VARIANCE"
                        else None,
                        name=name,
                    )
                )
        cutout = self.directory / "cutout.fits"
        expected = fragment(prepare_source(source, self.region), self.wavelength)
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
        actual = fragment(prepare_source(cutout, self.region), self.wavelength)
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
        filesystem.open.side_effect = lambda *args, **kwargs: remote()
        with (
            patch("inspect_fits.s3fs.S3FileSystem", return_value=filesystem),
            patch("inspect_fits.MAX_FITS_BYTES", 10),
            self.assertRaisesRegex(ValueError, "size limit"),
        ):
            fetch_fits(observation(), self.directory / "oversized.fits", self.region)
        other_band = {**self.region, "wavelengths": [{"min_um": 1.0, "max_um": 1.005}]}
        with (
            patch("inspect_fits.s3fs.S3FileSystem", return_value=filesystem),
            self.assertRaisesRegex(Rejected, "No configured wavelength pixels"),
        ):
            fetch_fits(observation(), self.directory / "wrong-band.fits", other_band)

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

    def test_main_bucket_reads_writes_and_missing_references(self):
        path = self.directory / "source.fits"
        path.write_bytes(b"fits")
        for key in ["version/source.fits", "sky/date/source.fits"]:
            client = MagicMock()
            upload_file(client, path, key)
            self.assertEqual(client.put_object.call_args.kwargs["Bucket"], "main")
            self.assertEqual(client.put_object.call_args.kwargs["Key"], key)
            body = MagicMock()
            body.iter_chunks.return_value = [b"reference"]
            client.get_object.return_value = {"Body": body}
            download_reference(client, key, path)
            client.get_object.assert_called_once_with(Bucket="main", Key=key)
            self.assertEqual(path.read_bytes(), b"reference")
            body.close.assert_called_once()

        client = MagicMock()
        client.head_object.return_value = {"ContentLength": path.stat().st_size}
        tile_key = upload_tile(client, path, "version")
        client.head_object.assert_called_once_with(Bucket="main", Key=tile_key)
        client.put_object.assert_not_called()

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
        client.get_object.assert_called_once_with(Bucket="main", Key=key)

    def test_storage_errors_do_not_fall_back(self):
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
                    [call(Bucket="main", Key="version/fragment.fits")] * attempts,
                )


if __name__ == "__main__":
    unittest.main()
