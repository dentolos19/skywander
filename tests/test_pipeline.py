import gzip
import json
import sys
import tempfile
import threading
import time
import unittest
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src/backend"))

import truststore

truststore.inject_into_ssl()

import numpy as np
import requests
from align import Rejected
from astropy import log
from astropy.io import fits
from astropy.time import Time
from atlas import fragment, prepare_source
from database import Bridge, DataError
from discover import discover, indexed_window, live_window, query_window
from helpers.fixtures import configuration, make_fits, observation
from inspect_fits import (
    cloud_location,
    crop_fits,
    fetch_fits,
    validate_url,
)
from publish import (
    Storage,
    StorageError,
    TileRegistry,
    download_reference,
    retry_storage,
    upload_file,
    upload_tile,
)
from region_budget import WorkLimit
from wavelength import spectral_wcs, wavelength_at_position


def sia_response(body):
    response = MagicMock()
    response.status_code = 200
    response.headers = {}
    response.__enter__.return_value = response
    response.raw.read1.side_effect = [body, b""]
    return response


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

    def test_index_bounds_and_incomplete_coverage(self):
        result = MagicMock()
        result.fetchone.return_value = {"complete": False}
        result.fetchall.return_value = []
        connection = MagicMock()
        connection.execute.return_value = result
        start, end = self.region["start"], self.region["end"]
        with (
            patch("database.connect", return_value=connection),
        ):
            connection.__enter__.return_value = connection
            with self.assertRaisesRegex(RuntimeError, "still building"):
                indexed_window(self.region, self.wavelength, start, end)
            result.fetchall.return_value = [
                {"metadata": {}, "etag": "revision", "scan": "scan"}
            ] * 101
            with self.assertRaises(WorkLimit):
                indexed_window(
                    {**self.region, "_request_limit": 100}, self.wavelength, start, end
                )

    def test_live_first_fallback_and_limits(self):
        args = (self.region, self.wavelength, self.region["start"], self.region["end"])
        with (
            patch("discover.live_window", return_value=[]) as live,
            patch("discover.indexed_window") as index,
        ):
            self.assertEqual(query_window(*args), [])
            live.assert_called_once()
            index.assert_not_called()
        with (
            patch("discover.live_window", side_effect=ValueError("bad response")),
            patch(
                "discover.indexed_window", return_value=[{"index_complete": False}]
            ) as index,
        ):
            self.assertEqual(query_window(*args), [{"index_complete": False}])
            index.assert_called_once()
        with (
            patch("discover.live_window", side_effect=WorkLimit("observations")),
            patch("discover.indexed_window") as index,
            self.assertRaises(WorkLimit),
        ):
            query_window(*args)
        index.assert_not_called()

    def test_live_union_validates_and_deduplicates_s3_identity(self):
        source = observation()
        row = {
            "obs_id": "test",
            "energy_bandpassname": "SPHEREx-D1",
            "access_url": source["source_url"],
            "access_format": "image/fits",
            "cloud_access": source["source_metadata"]["cloud_access"],
            "t_min": Time(source["observed_at"]).mjd,
        }
        table = MagicMock()
        table.colnames = list(row)
        table.__iter__.side_effect = lambda: iter([row])
        body = [b'<VOTABLE><INFO name="QUERY_STATUS" value="OK"/></VOTABLE>']
        with (
            patch("discover.requests.get") as get,
            patch("discover.parse_single_table") as parse,
        ):
            get.side_effect = lambda *_args, **_kwargs: sia_response(body[0])
            parse.return_value.to_table.return_value = table
            rows = live_window(
                {**self.region, "collection": "spherex_dr1_qr3"},
                self.wavelength,
                self.region["start"],
                self.region["end"],
            )
            self.assertEqual(get.call_count, 4)
            self.assertTrue(
                all(
                    call.kwargs["headers"] == {"Accept-Encoding": "identity"}
                    for call in get.call_args_list
                )
            )
            self.assertEqual(len(rows), 1)
            self.assertTrue(
                rows[0]["obs_publisher_did"].startswith("s3://nasa-irsa-spherex/")
            )
            body[0] = b'<VOTABLE><INFO name="QUERY_STATUS" value="OVERFLOW"/></VOTABLE>'
            with self.assertRaises(WorkLimit):
                live_window(
                    self.region,
                    self.wavelength,
                    self.region["start"],
                    self.region["end"],
                )

    def test_live_discovery_rejects_headers_after_deadline(self):
        response = MagicMock()
        response.status_code = 200
        indexed_rows = [{"discovery_source": "index"}]
        with (
            patch("discover.time.monotonic", side_effect=[100] + [131] * 10),
            patch("discover.requests.get") as get,
            patch("discover.indexed_window", return_value=indexed_rows) as index,
            self.assertLogs("discover", level="WARNING"),
        ):
            get.return_value.__enter__.return_value = response
            self.assertEqual(
                query_window(
                    self.region,
                    self.wavelength,
                    self.region["start"],
                    self.region["end"],
                ),
                indexed_rows,
            )
        response.raw.read1.assert_not_called()
        index.assert_called_once()
        for request in get.call_args_list:
            timeout = request.kwargs["timeout"].clone()
            timeout.start_connect()
            self.assertGreater(timeout.read_timeout, 20)
            self.assertEqual(timeout.connect_timeout, 5)

    def test_live_discovery_accepts_a_slow_valid_response(self):
        body = b'<VOTABLE><INFO name="QUERY_STATUS" value="OK"/></VOTABLE>'
        table = MagicMock()
        table.colnames = [
            "access_url",
            "access_format",
            "cloud_access",
            "obs_id",
            "energy_bandpassname",
            "t_min",
        ]
        table.__iter__.side_effect = lambda: iter([])
        with (
            patch("discover.time.monotonic", side_effect=[100] + [120] * 20),
            patch("discover.requests.get") as get,
            patch("discover.parse_single_table") as parse,
            patch("discover.indexed_window") as index,
        ):
            get.side_effect = lambda *_args, **_kwargs: sia_response(body)
            parse.return_value.to_table.return_value = table
            self.assertEqual(
                query_window(
                    self.region,
                    self.wavelength,
                    self.region["start"],
                    self.region["end"],
                ),
                [],
            )
            index.assert_not_called()

    def test_live_collection_failure_does_not_hide_overflow_or_return_partial(self):
        body = [b'<VOTABLE><INFO name="QUERY_STATUS" value="OVERFLOW"/></VOTABLE>']

        def get(_url, params, **_kwargs):
            if params["COLLECTION"] == "spherex_dr1":
                raise requests.Timeout("unavailable")
            return sia_response(body[0])

        table = MagicMock()
        table.colnames = [
            "access_url",
            "access_format",
            "cloud_access",
            "obs_id",
            "energy_bandpassname",
            "t_min",
        ]
        table.__iter__.side_effect = lambda: iter([])
        indexed_rows = [{"discovery_source": "index"}]
        args = (
            {**self.region, "collection": "spherex_dr1"},
            self.wavelength,
            self.region["start"],
            self.region["end"],
        )
        with (
            patch("discover.requests.get", side_effect=get),
            patch("discover.parse_single_table") as parse,
            patch("discover.indexed_window", return_value=indexed_rows) as index,
        ):
            parse.return_value.to_table.return_value = table
            with self.assertRaises(WorkLimit):
                query_window(*args)
            index.assert_not_called()

            body[0] = b'<VOTABLE><INFO name="QUERY_STATUS" value="OK"/></VOTABLE>'
            with self.assertLogs("discover", level="WARNING"):
                self.assertEqual(query_window(*args), indexed_rows)
            index.assert_called_once()

    def test_live_discovery_rejects_unexpected_compressed_sia_body(self):
        body = b'<VOTABLE><INFO name="QUERY_STATUS" value="OK"/></VOTABLE>'
        encoded = gzip.compress(body)

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.send_header("Content-Encoding", "gzip")
                self.send_header("Content-Length", str(len(encoded)))
                self.end_headers()
                self.wfile.write(encoded)

            def log_message(self, format, *args):
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        server_thread = threading.Thread(
            target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True
        )
        server_thread.start()
        real_get = requests.get
        url = f"http://127.0.0.1:{server.server_port}/SIA"
        indexed_rows = [{"discovery_source": "index"}]
        try:
            with (
                patch(
                    "discover.requests.get",
                    side_effect=lambda _url, **kwargs: real_get(url, **kwargs),
                ),
                patch("discover.parse_single_table") as parse,
                patch("discover.indexed_window", return_value=indexed_rows) as index,
                self.assertLogs("discover", level="WARNING"),
            ):
                self.assertEqual(
                    query_window(
                        self.region,
                        self.wavelength,
                        self.region["start"],
                        self.region["end"],
                    ),
                    indexed_rows,
                )
                parse.assert_not_called()
                index.assert_called_once()
        finally:
            server.shutdown()
            server.server_close()
            server_thread.join(timeout=1)

    def test_stalled_sia_collections_use_the_index_in_bounded_time(self):
        real_get = requests.get
        for stall in ("headers", "body", "trickle"):
            with self.subTest(stall=stall):
                release = threading.Event()

                class Handler(BaseHTTPRequestHandler):
                    mode = stall
                    release_event = release

                    def do_GET(self):
                        if self.mode in ("body", "trickle"):
                            self.send_response(200)
                            self.send_header("Content-Length", "64")
                            self.end_headers()
                            self.wfile.flush()
                        if self.mode == "trickle":
                            try:
                                while not self.release_event.is_set():
                                    self.wfile.write(b"x")
                                    self.wfile.flush()
                                    self.release_event.wait(0.03)
                            except (BrokenPipeError, ConnectionResetError):
                                pass
                            return
                        self.release_event.wait(1.5)

                    def log_message(self, format, *args):
                        pass

                server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
                server.daemon_threads = True
                server_thread = threading.Thread(
                    target=server.serve_forever,
                    kwargs={"poll_interval": 0.01},
                    daemon=True,
                )
                server_thread.start()
                url = f"http://127.0.0.1:{server.server_port}/SIA"
                indexed_rows = [{"discovery_source": "index"}]
                try:
                    with (
                        patch("discover.SIA_DEADLINE_SECONDS", 0.2),
                        patch("discover.SIA_CONNECT_TIMEOUT_SECONDS", 0.1),
                        patch(
                            "discover.requests.get",
                            side_effect=lambda _url, test_url=url, **kwargs: real_get(
                                test_url, **kwargs
                            ),
                        ),
                        patch("discover.indexed_window", return_value=indexed_rows),
                        self.assertLogs("discover", level="WARNING"),
                    ):
                        started = time.monotonic()
                        self.assertEqual(
                            query_window(
                                {**self.region, "collection": "spherex_dr1_qr3"},
                                self.wavelength,
                                self.region["start"],
                                self.region["end"],
                            ),
                            indexed_rows,
                        )
                        self.assertLess(time.monotonic() - started, 1)
                finally:
                    release.set()
                    server.shutdown()
                    server.server_close()
                    server_thread.join(timeout=1)

    def test_archive_url_boundary(self):
        for url in (
            "http://irsa.ipac.caltech.edu/file",
            "https://example.com/file",
            "https://user:pass@irsa.ipac.caltech.edu/file",
        ):
            with self.assertRaises(ValueError):
                validate_url(url)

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
        operation = MagicMock(side_effect=[DataError("unreachable"), None])
        with patch("publish.time.sleep"):
            retry_storage(operation)
        self.assertEqual(operation.call_count, 2)
        with BucketServer() as server:
            storage = server.storage()
            server.objects["aligned.fits"] = (b"too large", "application/fits")
            with (
                patch("publish.MAX_FITS_BYTES", 2),
                self.assertRaisesRegex(ValueError, "size limit"),
            ):
                download_reference(
                    storage, "aligned.fits", self.directory / "reference.fits"
                )

    def test_main_bucket_reads_writes_and_missing_references(self):
        path = self.directory / "source.fits"
        path.write_bytes(b"fits")
        with BucketServer() as server:
            storage = server.storage()
            for key in [
                "version/source.fits",
                "sky/date/source.fits",
                "regions/a b/source.fits",
            ]:
                path.write_bytes(b"fits")
                upload_file(storage, path, key)
                self.assertEqual(server.objects[key], (b"fits", "application/fits"))
                server.objects[key] = (b"reference", "application/fits")
                download_reference(storage, key, path)
                self.assertEqual(path.read_bytes(), b"reference")

            server.requests.clear()
            tile_key = upload_tile(storage, path, "version", TileRegistry())
            self.assertEqual(server.requests, [("HEAD", tile_key), ("PUT", tile_key)])
            server.requests.clear()
            self.assertEqual(
                upload_tile(storage, path, "version", TileRegistry()), tile_key
            )
            self.assertEqual(server.requests, [("HEAD", tile_key)])

            server.requests.clear()
            with self.assertRaises(FileNotFoundError):
                download_reference(storage, "version/fragment.fits", path)
            self.assertEqual(server.requests, [("GET", "version/fragment.fits")])

    def test_storage_errors_do_not_fall_back(self):
        path = self.directory / "reference.fits"
        for status, attempts in [(403, 1), (500, 3)]:
            with (
                self.subTest(status=status),
                patch("publish.time.sleep"),
                BucketServer() as server,
            ):
                server.failure = status
                with self.assertRaises(StorageError) as caught:
                    download_reference(server.storage(), "version/fragment.fits", path)
                self.assertEqual(caught.exception.status, status)
                self.assertEqual(
                    server.requests, [("GET", "version/fragment.fits")] * attempts
                )


class BucketServer:
    """The data bridge's object routes, served from memory."""

    def __init__(self):
        from urllib.parse import unquote

        self.objects: dict[str, tuple[bytes, str]] = {}
        self.requests: list[tuple[str, str]] = []
        self.failure: int | None = None
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format, *args):
                pass

            def handle_object(self):
                key = unquote(self.path.removeprefix("/data/objects/"))
                outer.requests.append((self.command, key))
                if outer.failure:
                    self.send_response(outer.failure)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                if self.command == "PUT":
                    body = self.rfile.read(int(self.headers["Content-Length"]))
                    outer.objects[key] = (body, self.headers["Content-Type"])
                    self.send_response(200)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                if key not in outer.objects:
                    self.send_response(404)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                body, content_type = outer.objects[key]
                self.send_response(200)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                if self.command == "GET":
                    self.wfile.write(body)

            do_GET = do_HEAD = do_PUT = handle_object

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    def storage(self):
        return Storage(Bridge(f"http://127.0.0.1:{self.server.server_address[1]}/data"))

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *_):
        self.server.shutdown()
        self.server.server_close()


if __name__ == "__main__":
    unittest.main()
