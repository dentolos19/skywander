import io
import math
import os
import sys
import unittest
import uuid
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src-worker"))
import truststore

truststore.inject_into_ssl()
from astropy.io import fits
from observation_index import (
    bootstrap_sources,
    next_partition,
    read_metadata,
    seed_sources,
    sync_page,
)

KEY = "qr3/level2/2026W20_2A/l2b-v27-2026-267/1/level2_2026W20_2A_0001_1D1_spx_l2b-v27-2026-267.fits"


class HeaderTests(unittest.TestCase):
    def test_startup_verifies_all_detectors_for_unindexed_examples_only(self):
        connection = MagicMock()
        prefix = "/".join(KEY.split("/")[:3]) + "/"
        connection.execute.side_effect = [[{"key": KEY}], [{"prefix": prefix}]]
        with (
            patch("observation_index.Path.read_text", return_value='["' + KEY + '"]'),
            patch("observation_index.seed_sources") as seed,
        ):
            bootstrap_sources(MagicMock(), connection)
        keys = seed.call_args.args[2]
        self.assertEqual(len(keys), 5)
        self.assertNotIn(KEY, keys)
        self.assertTrue(
            all(
                f"/{i}/" in keys[i - 2] and f"D{i}_spx" in keys[i - 2]
                for i in range(2, 7)
            )
        )
        connection.execute.side_effect = [[], []]
        with (
            patch("observation_index.Path.read_text", return_value='["' + KEY + '"]'),
            patch("observation_index.seed_sources") as seed,
        ):
            bootstrap_sources(MagicMock(), connection)
        seed.assert_not_called()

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

    def test_seed_validates_keys_before_any_remote_access(self):
        client = MagicMock()
        for keys in ([], ["https://example.org/source.fits"], [KEY] * 1001):
            with self.assertRaises(ValueError):
                seed_sources(client, MagicMock(), keys)
        client.head_object.assert_not_called()

    def test_seed_preserves_bootstrap_cursor_and_never_certifies_completeness(self):
        client = self.client()
        client.head_object.return_value = {
            "ETag": '"revision"',
            "ContentLength": 66000000,
        }
        connection = MagicMock()
        scan = uuid.uuid4()
        connection.execute.return_value.fetchone.return_value = {
            "published_scan": scan,
            "scanning": scan,
            "cursor": "resume-here",
        }
        seed_sources(client, connection, [KEY])
        sql = [call.args[0] for call in connection.execute.call_args_list]
        self.assertFalse(
            any(
                "cursor=" in statement or "scanning=NULL" in statement
                for statement in sql
            )
        )
        self.assertEqual(
            connection.cursor.return_value.__enter__.return_value.executemany.call_count,
            1,
        )
        self.assertEqual(client.get_object.call_args.kwargs["IfMatch"], '"revision"')
        self.assertEqual(connection.execute.call_args.args[1][:2], (scan, scan))

    def test_seed_cannot_modify_a_completed_partition(self):
        client = self.client()
        client.head_object.return_value = {
            "ETag": '"revision"',
            "ContentLength": 66000000,
        }
        connection = MagicMock()
        connection.execute.return_value.fetchone.return_value = {
            "published_scan": uuid.uuid4(),
            "scanning": None,
        }
        with self.assertRaisesRegex(ValueError, "full refresh"):
            seed_sources(client, connection, [KEY])
        connection.cursor.assert_not_called()

    def test_next_partition_uses_six_day_refresh_window(self):
        connection = MagicMock()
        next_partition(connection)
        query = connection.execute.call_args.args[0]
        self.assertIn("interval '6 days'", query)
        self.assertNotIn("interval '1 day'", query)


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
    def test_seeded_hints_are_reconciled_with_completed_listing(self):
        from urllib.parse import urlparse

        from database import connect

        url = os.environ["ATLAS_TEST_DATABASE_URL"]
        self.assertIn(urlparse(url).hostname, ("localhost", "127.0.0.1"))
        period = f"2099W52_{uuid.uuid4().hex}"
        prefix = f"qr3/level2/{period}/"
        keys = [
            f"{prefix}l2b-v27-2026-267/1/level2_{period}_{i:04}_1D1_spx_l2b-v27-2026-267.fits"
            for i in range(1, 7)
        ]
        confirmed, absent, revised, changed, listed, late = keys
        etags = {key: "original" for key in keys}
        client = MagicMock()
        client.head_object.side_effect = lambda **kwargs: {
            "ETag": etags[kwargs["Key"]],
            "ContentLength": 100,
        }
        client.list_objects_v2.side_effect = [
            {
                "IsTruncated": True,
                "NextContinuationToken": "next-page",
                "Contents": [
                    {"Key": confirmed, "ETag": "original", "Size": 100},
                    {"Key": revised, "ETag": "revision-two", "Size": 100},
                    {"Key": changed, "ETag": "original", "Size": 100},
                ],
            },
            {
                "IsTruncated": False,
                "Contents": [{"Key": listed, "ETag": "original", "Size": 100}],
            },
        ]

        def metadata(_client, item):
            return {
                "key": item["Key"],
                "etag": item["ETag"],
                "bytes": item["Size"],
                "detector": 1,
                "observed_at": datetime(2026, 5, 14, tzinfo=UTC),
                "em_min": 0.7,
                "em_max": 1.12,
                "x": 1,
                "y": 0,
                "z": 0,
                "radius": 0.4,
                "chord": 2 * math.sin(math.radians(0.4) / 2),
                "metadata": {"index_key": item["Key"]},
            }

        with connect(url) as connection:
            try:
                with connection.transaction():
                    connection.execute(
                        "INSERT INTO spherex_releases(release) VALUES('qr3') ON CONFLICT DO NOTHING"
                    )
                    connection.execute(
                        "INSERT INTO spherex_partitions(prefix,release) VALUES(%s,'qr3')",
                        (prefix,),
                    )

                    def partition():
                        return connection.execute(
                            "SELECT * FROM spherex_partitions WHERE prefix=%s",
                            (prefix,),
                        ).fetchone()

                    def rows():
                        records = connection.execute(
                            "SELECT key,etag,metadata FROM spherex_observations WHERE partition=%s",
                            (prefix,),
                        ).fetchall()
                        return {record["key"]: record for record in records}

                    with patch(
                        "observation_index.read_metadata", side_effect=metadata
                    ) as read:
                        seed_sources(
                            client, connection, [confirmed, absent, revised, changed]
                        )
                        self.assertFalse(
                            connection.execute(
                                "SELECT * FROM spherex_index_status()"
                            ).fetchone()["complete"]
                        )
                        scan = partition()["scanning"]
                        self.assertEqual(partition()["published_scan"], scan)
                        self.assertTrue(
                            all(
                                row["metadata"]["index_seeded"]
                                for row in rows().values()
                            )
                        )

                        read.reset_mock()
                        sync_page(client, connection, partition())
                        read.assert_called_once_with(
                            client,
                            {"Key": revised, "ETag": "revision-two", "Size": 100},
                        )
                        after_first = rows()
                        self.assertEqual(partition()["cursor"], "next-page")
                        for key in (confirmed, revised, changed):
                            self.assertNotIn(
                                "index_seeded", after_first[key]["metadata"]
                            )
                        self.assertTrue(after_first[absent]["metadata"]["index_seeded"])

                        # Reseeding an already listed ETag must preserve confirmation.
                        # A newly changed ETag and an unlisted late hint stay unconfirmed.
                        etags[revised] = "revision-two"
                        etags[changed] = "revision-after-listing"
                        seed_sources(
                            client, connection, [confirmed, revised, changed, late]
                        )
                        after_seed = rows()
                        for key in (confirmed, revised):
                            self.assertNotIn(
                                "index_seeded", after_seed[key]["metadata"]
                            )
                        for key in (absent, changed, late):
                            self.assertTrue(after_seed[key]["metadata"]["index_seeded"])
                        self.assertEqual(
                            after_seed[changed]["etag"], "revision-after-listing"
                        )

                        read.reset_mock()
                        sync_page(client, connection, partition())
                        read.assert_called_once_with(
                            client, {"Key": listed, "ETag": "original", "Size": 100}
                        )
                        self.assertEqual(
                            client.list_objects_v2.call_args.kwargs[
                                "ContinuationToken"
                            ],
                            "next-page",
                        )
                        self.assertEqual(partition()["published_scan"], scan)
                        self.assertIsNone(partition()["scanning"])
                        self.assertIsNone(partition()["cursor"])
                        final = rows()
                        self.assertEqual(set(final), {confirmed, revised, listed})
                        self.assertEqual(final[revised]["etag"], "revision-two")
                        self.assertTrue(
                            all(
                                "index_seeded" not in row["metadata"]
                                for row in final.values()
                            )
                        )
                    raise RuntimeError("rollback test data")
            except RuntimeError as error:
                self.assertEqual(str(error), "rollback test data")

    def test_failed_partition_cooldown_does_not_block_other_work(self):
        from database import connect

        with connect(os.environ["ATLAS_TEST_DATABASE_URL"]) as c:
            try:
                with c.transaction():
                    c.execute(
                        "INSERT INTO spherex_releases(release) VALUES('qr3') ON CONFLICT DO NOTHING"
                    )
                    c.execute(
                        "UPDATE spherex_partitions SET error='temporarily deferred',updated_at=now()"
                    )
                    names = [
                        "qr3/level2/selection-" + str(uuid.uuid4()) + "/"
                        for _ in range(3)
                    ]
                    c.execute(
                        "INSERT INTO spherex_partitions(prefix,release,error,updated_at) VALUES(%s,'qr3','bad header',now()),(%s,'qr3',NULL,NULL),(%s,'qr3','retryable',now()-interval '10 minutes')",
                        names,
                    )
                    self.assertEqual(next_partition(c)["prefix"], names[1])
                    self.assertEqual(next_partition(c, names[0])["prefix"], names[0])
                    c.execute(
                        "DELETE FROM spherex_partitions WHERE prefix=%s", (names[1],)
                    )
                    self.assertEqual(next_partition(c)["prefix"], names[2])
                    raise RuntimeError("rollback test data")
            except RuntimeError as error:
                self.assertEqual(str(error), "rollback test data")

    def test_completed_partition_respects_six_day_refresh_window(self):
        from database import connect

        with connect(os.environ["ATLAS_TEST_DATABASE_URL"]) as c:
            try:
                with c.transaction():
                    c.execute(
                        "INSERT INTO spherex_releases(release) VALUES('qr3') ON CONFLICT DO NOTHING"
                    )
                    c.execute(
                        "UPDATE spherex_partitions SET published_scan=%s,scanning=NULL,error=NULL,updated_at=now()",
                        (uuid.uuid4(),),
                    )
                    fresh = f"qr3/level2/fresh-{uuid.uuid4()}/"
                    stale = f"qr3/level2/stale-{uuid.uuid4()}/"
                    c.execute(
                        """INSERT INTO spherex_partitions(prefix,release,published_scan,scanning,error,updated_at)
                        VALUES(%s,'qr3',%s,NULL,NULL,now()-interval '2 days'),
                              (%s,'qr3',%s,NULL,NULL,now()-interval '7 days')""",
                        (fresh, uuid.uuid4(), stale, uuid.uuid4()),
                    )
                    self.assertEqual(next_partition(c)["prefix"], stale)
                    c.execute(
                        "DELETE FROM spherex_partitions WHERE prefix=%s", (stale,)
                    )
                    self.assertIsNone(next_partition(c))
                    raise RuntimeError("rollback test data")
            except RuntimeError as error:
                self.assertEqual(str(error), "rollback test data")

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
