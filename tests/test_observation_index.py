import io
import math
import os
import sys
import unittest
import uuid
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src-worker"))
import truststore

truststore.inject_into_ssl()
from astropy.io import fits
from observation_index import read_metadata, sync_page

KEY = "qr3/level2/2026W20_2A/l2b-v27-2026-267/1/level2_2026W20_2A_0001_1D1_spx_l2b-v27-2026-267.fits"


class HeaderTests(unittest.TestCase):
    def client(self):
        primary = fits.Header({"SIMPLE": True, "BITPIX": 8, "NAXIS": 0, "EXTEND": True})
        image = fits.Header(
            {
                "XTENSION": "IMAGE",
                "BITPIX": -32,
                "NAXIS": 2,
                "NAXIS1": 2040,
                "NAXIS2": 2040,
                "PCOUNT": 0,
                "GCOUNT": 1,
                "EXTNAME": "IMAGE",
                "DETECTOR": 1,
                "OBSID": "2026W20_2A_0001_1",
                "MJD-OBS": 61174.5,
                "MJD-END": 61174.501,
                "TIMESYS": "UTC",
                "CTYPE1": "RA---TAN",
                "CTYPE2": "DEC--TAN",
                "CRPIX1": 1020.5,
                "CRPIX2": 1020.5,
                "CRVAL1": 359.9,
                "CRVAL2": 89.0,
                "CDELT1": -0.0017,
                "CDELT2": 0.0017,
            }
        )
        data = (primary.tostring() + image.tostring()).encode("ascii")
        client = MagicMock()
        client.get_object.return_value = {
            "ResponseMetadata": {"HTTPStatusCode": 206},
            "ContentLength": len(data),
            "Body": io.BytesIO(data),
        }
        return client

    def test_header_only_identity_utc_and_spherical_footprint(self):
        client = self.client()
        row = read_metadata(
            client, {"Key": KEY, "ETag": '"revision"', "Size": 66000000}
        )
        self.assertEqual(row["metadata"]["cloud_access"]["aws"]["key"], KEY)
        self.assertEqual(row["observed_at"].isoformat(), "2026-05-14T12:00:00+00:00")
        self.assertAlmostEqual(sum(row[n] ** 2 for n in ("x", "y", "z")), 1)
        self.assertLess(row["radius"], 5)
        self.assertEqual(client.get_object.call_args.kwargs["Range"], "bytes=0-65535")
        self.assertEqual(client.get_object.call_args.kwargs["IfMatch"], '"revision"')
        with self.assertRaises(ValueError):
            read_metadata(
                self.client(),
                {
                    "Key": KEY.replace("/1/", "/2/"),
                    "ETag": "revision",
                    "Size": 66000000,
                },
            )

    def test_ignored_range_and_incomplete_page_never_publish(self):
        client = self.client()
        client.get_object.return_value["ResponseMetadata"]["HTTPStatusCode"] = 200
        with self.assertRaisesRegex(ValueError, "bounded header range"):
            read_metadata(client, {"Key": KEY, "ETag": "revision", "Size": 66000000})
        client = MagicMock()
        client.list_objects_v2.return_value = {"IsTruncated": True, "Contents": []}
        connection = MagicMock()
        part = {
            "prefix": "qr3/level2/2026W20_2A/",
            "scanning": uuid.uuid4(),
            "cursor": None,
            "published_scan": None,
        }
        with self.assertRaisesRegex(ValueError, "continuation token"):
            sync_page(client, connection, part)
        self.assertFalse(connection.execute.called)

    def test_header_failure_preserves_old_published_scan_and_cursor(self):
        client = MagicMock()
        client.list_objects_v2.return_value = {
            "IsTruncated": False,
            "Contents": [{"Key": KEY, "ETag": "new", "Size": 100}],
        }
        connection = MagicMock()
        connection.execute.return_value.fetchone.return_value = None
        part = {
            "prefix": "qr3/level2/2026W20_2A/",
            "scanning": uuid.uuid4(),
            "cursor": "checkpoint",
            "published_scan": uuid.uuid4(),
        }
        with (
            patch(
                "observation_index.read_metadata", side_effect=ValueError("bad header")
            ),
            self.assertRaises(ValueError),
        ):
            sync_page(client, connection, part)
        self.assertFalse(
            any("UPDATE" in call.args[0] for call in connection.execute.call_args_list)
        )


class ContainerTests(unittest.TestCase):
    def test_private_index_task_is_bounded_and_does_not_drain_region_jobs(self):
        import threading

        from worker import Server

        server = Server.__new__(Server)
        server.lock = threading.Lock()
        server.busy = False
        with (
            patch("worker.threading.Thread") as thread,
            patch("worker.subprocess.run") as run,
        ):
            server.index()
            self.assertTrue(server.busy)
            server.index()
            self.assertEqual(thread.call_count, 1)
            thread.call_args.kwargs["target"]()
            self.assertFalse(server.busy)
            self.assertEqual(run.call_args.kwargs["timeout"], 600)
            self.assertEqual(run.call_args.args[0][-2:], ["--pages", "10"])


@unittest.skipUnless(
    os.environ.get("ATLAS_TEST_DATABASE_URL"), "requires local catalog database"
)
class SpatialTests(unittest.TestCase):
    def test_wrap_poles_and_invisible_drafts(self):
        from urllib.parse import urlparse

        from database import connect
        from psycopg.types.json import Jsonb

        url = os.environ["ATLAS_TEST_DATABASE_URL"]
        self.assertIn(urlparse(url).hostname, ("localhost", "127.0.0.1"))
        with connect(url) as c:
            try:
                with c.transaction():
                    c.execute(
                        "INSERT INTO spherex_releases(release) VALUES('dr1') ON CONFLICT DO NOTHING"
                    )
                    for ra, dec, published in [
                        (359.9, 0, True),
                        (180, 89.9, True),
                        (0, 0, False),
                    ]:
                        scan = uuid.uuid4()
                        prefix = "dr1/level2/test-" + str(scan) + "/"
                        c.execute(
                            "INSERT INTO spherex_partitions(prefix,release,published_scan) VALUES(%s,%s,%s)",
                            (prefix, "dr1", scan if published else None),
                        )
                        x = math.cos(math.radians(dec)) * math.cos(math.radians(ra))
                        y = math.cos(math.radians(dec)) * math.sin(math.radians(ra))
                        z = math.sin(math.radians(dec))
                        c.execute(
                            """INSERT INTO spherex_observations(scan,key,partition,etag,bytes,detector,observed_at,em_min,em_max,x,y,z,radius,chord,metadata)
                          VALUES(%s,%s,%s,'revision',1,1,'2020-01-01',0.7,1.12,%s,%s,%s,0.4,%s,%s)""",
                            (
                                scan,
                                str(scan),
                                prefix,
                                x,
                                y,
                                z,
                                2 * math.sin(math.radians(0.4) / 2),
                                Jsonb({}),
                            ),
                        )
                    for ra, dec in [(0, 0), (0, 89.9)]:
                        rows = c.execute(
                            "SELECT * FROM spherex_search(%s,%s,0.1,'2020-01-01','2020-01-02',0.9,0.94,ARRAY['dr1'])",
                            (ra, dec),
                        ).fetchall()
                        self.assertEqual(len(rows), 1)
                    self.assertEqual(
                        c.execute(
                            "SELECT count(*) as n FROM spherex_search(180,0,0.1,'2020-01-01','2020-01-02',0.9,0.94,ARRAY['dr1'])"
                        ).fetchone()["n"],
                        0,
                    )
                    raise RuntimeError("rollback test data")
            except RuntimeError as e:
                self.assertEqual(str(e), "rollback test data")


if __name__ == "__main__":
    unittest.main()
