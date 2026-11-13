"""Region storage prefixes and path-only migration preserve scientific metadata."""

import copy
import io
import os
import unittest
from unittest.mock import MagicMock, Mock, patch

import test_atlas
from botocore.exceptions import ClientError
from botocore.response import StreamingBody
from database import connect
from migrate_storage import (
    candidate_references,
    copy_verified,
    lock_catalog,
    metadata_keys,
    migrate,
)
from psycopg.types.json import Jsonb
from publish import asset_prefix


class RegionStorageTest(unittest.TestCase):
    def candidate_fixture(self):
        region = "18a0128b-913f-4742-85dd-5dd8dc282256"
        version = "a" * 24
        prefix = f"regions/{region}/{version}"
        run = "00000000-0000-4000-8000-000000000003"
        candidate = "0123456789abcdef"
        snapshot = "00000000-0000-4000-8000-000000000004"
        owner = {
            "id": run,
            "region_id": region,
            "generation": "00000000-0000-4000-8000-000000000002",
            "snapshot_ids": [snapshot],
            "matched": 1,
            "snapshot_versions": [version],
            "summary": {
                "exposures": {
                    "available": True,
                    "frames_total": 2,
                    "key": f"{version}/exposures/{run}-2.png",
                }
            },
        }
        row = {
            "id": "00000000-0000-4000-8000-000000000005",
            "run_id": run,
            "candidate_key": candidate,
            "evidence": {
                "cutouts": {
                    "available": True,
                    "key": f"{version}/candidates/{run}/{candidate}.png",
                }
            },
        }
        return owner, row, version, prefix

    def test_candidate_and_region_exposure_references_are_rewritten(self):
        owner, row, version, prefix = self.candidate_fixture()
        original_owner, original_row = copy.deepcopy(owner), copy.deepcopy(row)
        connection, storage = Mock(), Mock()

        def execute(query, *_):
            if "FROM atlas_candidate_runs r" in query:
                return Mock(fetchall=Mock(return_value=[owner]))
            if "FROM atlas_candidates WHERE" in query:
                return Mock(fetchall=Mock(return_value=[row]))
            return Mock()

        connection.execute.side_effect = execute
        candidate_references(connection, storage, {version: prefix}, "write")
        updates = [
            call
            for call in connection.execute.call_args_list
            if call.args[0].startswith("UPDATE")
        ]
        self.assertEqual(len(updates), 2)
        candidate_evidence = updates[0].args[1][0].obj
        run_summary = updates[1].args[1][0].obj
        self.assertEqual(
            candidate_evidence["cutouts"]["key"],
            f"{prefix}/candidates/{row['run_id']}/{row['candidate_key']}.png",
        )
        self.assertEqual(
            run_summary["exposures"]["key"], f"{prefix}/exposures/{owner['id']}-2.png"
        )
        self.assertEqual(storage.head_object.call_count, 2)
        self.assertEqual((owner, row), (original_owner, original_row))
        owner["summary"], row["evidence"] = run_summary, candidate_evidence
        candidate_references(connection, storage, {version: prefix}, "verify")

    def test_candidate_references_reject_ambiguous_or_unowned_keys(self):
        owner, row, version, prefix = self.candidate_fixture()
        connection, storage = Mock(), Mock()

        def execute(query, *_):
            return Mock(
                fetchall=Mock(
                    return_value=[owner]
                    if "FROM atlas_candidate_runs r" in query
                    else [row]
                )
            )

        connection.execute.side_effect = execute
        bad_cases = (
            ("missing snapshot", lambda: owner.update(matched=0)),
            (
                "multiple versions",
                lambda: owner.update(snapshot_versions=[version, "b" * 24]),
            ),
            (
                "other run",
                lambda: row.update(run_id="00000000-0000-4000-8000-000000000009"),
            ),
            (
                "cross region",
                lambda: row["evidence"]["cutouts"].update(
                    key=f"regions/00000000-0000-4000-8000-000000000009/{version}/candidates/{row['run_id']}/{row['candidate_key']}.png"
                ),
            ),
            (
                "cross version",
                lambda: row["evidence"]["cutouts"].update(
                    key=f"{'b' * 24}/candidates/{row['run_id']}/{row['candidate_key']}.png"
                ),
            ),
        )
        for name, change in bad_cases:
            with self.subTest(name=name):
                owner, row, _, _ = self.candidate_fixture()
                change()
                with self.assertRaises(ValueError):
                    candidate_references(
                        connection, storage, {version: prefix}, "write"
                    )

    def test_candidate_reference_verification_refuses_legacy_paths(self):
        owner, row, version, prefix = self.candidate_fixture()
        connection, storage = Mock(), Mock()
        connection.execute.side_effect = lambda query, *_: Mock(
            fetchall=Mock(
                return_value=[owner]
                if "FROM atlas_candidate_runs r" in query
                else [row]
            )
        )
        with self.assertRaisesRegex(ValueError, "legacy storage"):
            candidate_references(connection, storage, {version: prefix}, "verify")
        storage.head_object.assert_not_called()

    def test_delete_never_starts_if_metadata_write_or_final_verification_fails(self):
        owner, _row, version, _prefix = self.candidate_fixture()
        connection, storage = MagicMock(), MagicMock()
        connection.__enter__.return_value = connection
        connection.execute.return_value.fetchall.return_value = [
            {"version": version, "region_id": owner["region_id"]}
        ]
        storage.get_paginator.return_value.paginate.return_value = [
            {"Contents": [{"Key": f"{version}/sources/old.fits"}]}
        ]
        for failing_mode in ("write", "verify"):
            with self.subTest(failing_mode=failing_mode):
                storage.delete_object.reset_mock()

                def references(
                    _connection, _storage, _versions, mode, expected=failing_mode
                ):
                    if mode == expected:
                        raise ValueError("reference check failed")

                with (
                    patch.dict(os.environ, {"DATABASE_URL": "unused"}),
                    patch("migrate_storage.connect", return_value=connection),
                    patch("migrate_storage.storage_client", return_value=storage),
                    patch("migrate_storage.copy_verified"),
                    patch("migrate_storage.lock_catalog", return_value=False),
                    patch("migrate_storage.catalog_references", side_effect=references),
                    self.assertRaisesRegex(ValueError, "reference check failed"),
                ):
                    migrate(apply=True, delete_old=True)
                storage.delete_object.assert_not_called()

    def test_catalog_locks_handle_absent_and_incomplete_candidate_tables(self):
        connection = Mock()
        connection.execute.side_effect = [
            Mock(),
            Mock(),
            Mock(fetchone=Mock(return_value={"runs": False, "candidates": False})),
            Mock(fetchone=Mock(return_value=None)),
        ]
        self.assertFalse(lock_catalog(connection))
        connection.execute.side_effect = [
            Mock(),
            Mock(),
            Mock(fetchone=Mock(return_value={"runs": True, "candidates": False})),
        ]
        with self.assertRaisesRegex(ValueError, "incomplete"):
            lock_catalog(connection)

    @unittest.skipUnless(
        os.environ.get("ATLAS_INTEGRATION") == "1",
        "Local Postgres integration is disabled",
    )
    def test_candidate_migration_queries_real_generation_ownership(self):
        owner, row, version, prefix = self.candidate_fixture()
        request = "00000000-0000-4000-8000-000000000001"
        with (
            connect(os.environ["DATABASE_URL"]) as connection,
            connection.transaction(),
        ):
            connection.execute(
                "CREATE TEMP TABLE atlas_region_requests (id uuid PRIMARY KEY, region_id uuid)"
            )
            connection.execute(
                "CREATE TEMP TABLE atlas_region_generations (id uuid PRIMARY KEY, request_id uuid, snapshot_ids jsonb)"
            )
            connection.execute(
                "CREATE TEMP TABLE atlas_snapshots (id uuid PRIMARY KEY, atlas_version text, metadata jsonb)"
            )
            connection.execute(
                "CREATE TEMP TABLE atlas_candidate_runs (id uuid PRIMARY KEY, request_id uuid, generation_id uuid, summary jsonb)"
            )
            connection.execute(
                "CREATE TEMP TABLE atlas_candidates (id uuid PRIMARY KEY, run_id uuid, candidate_key text, evidence jsonb)"
            )
            connection.execute(
                "INSERT INTO atlas_region_requests VALUES (%s,%s)",
                (request, owner["region_id"]),
            )
            connection.execute(
                "INSERT INTO atlas_region_generations VALUES (%s,%s,%s)",
                (owner["generation"], request, Jsonb(owner["snapshot_ids"])),
            )
            connection.execute(
                "INSERT INTO atlas_snapshots VALUES (%s,%s,%s)",
                (
                    owner["snapshot_ids"][0],
                    version,
                    Jsonb({"region_request_id": request}),
                ),
            )
            connection.execute(
                "INSERT INTO atlas_candidate_runs VALUES (%s,%s,%s,%s)",
                (owner["id"], request, owner["generation"], Jsonb(owner["summary"])),
            )
            connection.execute(
                "INSERT INTO atlas_candidates VALUES (%s,%s,%s,%s)",
                (
                    row["id"],
                    row["run_id"],
                    row["candidate_key"],
                    Jsonb(row["evidence"]),
                ),
            )
            storage = Mock()
            candidate_references(connection, storage, {version: prefix}, "write")
            candidate_references(connection, storage, {version: prefix}, "verify")
            stored = connection.execute(
                "SELECT evidence FROM atlas_candidates"
            ).fetchone()["evidence"]
            self.assertTrue(stored["cutouts"]["key"].startswith(prefix))
            connection.execute(
                "UPDATE atlas_snapshots SET metadata=%s",
                (Jsonb({"region_request_id": owner["generation"]}),),
            )
            with self.assertRaisesRegex(ValueError, "owning generation"):
                candidate_references(connection, storage, {version: prefix}, "verify")

    def test_copy_verifies_contents_and_never_overwrites_a_different_copy(self):
        def response(data):
            return {"Body": StreamingBody(io.BytesIO(data), len(data))}

        storage = Mock()
        missing = ClientError(
            {"ResponseMetadata": {"HTTPStatusCode": 404}}, "GetObject"
        )
        storage.get_object.side_effect = [response(b"fits"), missing, response(b"fits")]
        copied = []
        storage.put_object.side_effect = lambda **kwargs: copied.append(
            kwargs["Body"].read()
        )
        copy_verified(storage, "old", "new")
        self.assertEqual(copied, [b"fits"])
        storage.reset_mock()
        storage.get_object.side_effect = [response(b"fits"), response(b"different")]
        with self.assertRaisesRegex(ValueError, "Copied object differs"):
            copy_verified(storage, "old", "new")
        storage.put_object.assert_not_called()

    def test_prefix_and_metadata_migration_are_stable(self):
        region = "18a0128b-913f-4742-85dd-5dd8dc282256"
        version = "a" * 24
        self.assertTrue(
            asset_prefix(test_atlas.atlas_config()["atlas"], version).startswith(
                "regions/"
            )
        )
        prefix = asset_prefix({"region_id": region}, version)
        self.assertEqual(prefix, f"regions/{region}/{version}")
        metadata = {
            "source_key": f"{version}/sources/id/source.fits",
            "groups": {
                "0.910um": {"key": f"{version}/sources/id/0.910um/fragment.fits"}
            },
            "asset_keys": {"a/tile.png": f"{version}/tiles/hash.png"},
            "source_metadata": {"original": f"{version}/unchanged"},
        }
        original = copy.deepcopy(metadata)
        migrated = metadata_keys(metadata, version, prefix)
        self.assertEqual(metadata, original)
        self.assertEqual(migrated["source_key"], f"{prefix}/sources/id/source.fits")
        self.assertEqual(
            migrated["groups"]["0.910um"]["key"],
            f"{prefix}/sources/id/0.910um/fragment.fits",
        )
        self.assertEqual(
            migrated["asset_keys"]["a/tile.png"], f"{prefix}/tiles/hash.png"
        )
        self.assertEqual(migrated["source_metadata"], original["source_metadata"])
        self.assertEqual(metadata_keys(migrated, version, prefix), migrated)
        for atlas, invalid in (
            ({}, version),
            ({"region_id": "../other"}, version),
            ({"region_id": region}, "../other"),
        ):
            with self.assertRaises(ValueError):
                asset_prefix(atlas, invalid)

    def test_migration_rejects_cross_region_and_cross_version_references(self):
        version = "a" * 24
        prefix = f"regions/18a0128b-913f-4742-85dd-5dd8dc282256/{version}"
        for key in (
            f"{'b' * 24}/sources/id/source.fits",
            f"regions/00000000-0000-5000-8000-000000000001/{version}/tiles/hash.png",
            f"{prefix}-other/sources/id/source.fits",
        ):
            with (
                self.subTest(key=key),
                self.assertRaisesRegex(ValueError, "owning region/version"),
            ):
                metadata_keys({"source_key": key}, version, prefix)
