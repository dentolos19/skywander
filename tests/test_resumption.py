"""Overlapping cutouts reuse bounded upstream byte blocks."""

import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src/backend"))

from fsspec.caching import BlockCache
from helpers.fixtures import ROOT, configuration, observation
from inspect_fits import fetch_fits, shared_reads


class ResumptionTests(unittest.TestCase):
    def test_overlapping_cutouts_share_upstream_blocks(self):
        fetch = MagicMock(side_effect=lambda start, end: b"x" * (end - start))
        remotes = []
        for _ in range(2):
            remote = MagicMock()
            remote.size = 16
            remote.details = {"ETag": "same-source"}
            remote.cache = BlockCache(1 << 20, fetch, 16, maxblocks=4)
            remote.__enter__.return_value = remote
            remotes.append(remote)

        def open_fits(remote, **_):
            remote.cache._fetch(0, 4)
            return MagicMock()

        (ROOT / ".tmp").mkdir(exist_ok=True)
        with (
            tempfile.TemporaryDirectory(dir=ROOT / ".tmp") as temp,
            shared_reads(),
            patch("inspect_fits.s3fs.S3FileSystem") as filesystem,
            patch("inspect_fits.fits.open", side_effect=open_fits),
            patch(
                "inspect_fits.crop_fits",
                side_effect=lambda hdul, region, path: path.write_bytes(b"fits"),
            ),
        ):
            filesystem.return_value.open.side_effect = remotes
            region = configuration()["regions"][0]
            for index in range(2):
                fetch_fits(observation(), Path(temp) / f"{index}.fits", region)
            self.assertEqual(fetch.call_count, 1)
            self.assertEqual(filesystem.call_args.kwargs["default_block_size"], 1 << 20)
