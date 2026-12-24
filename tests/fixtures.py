"""Small synthetic observations, clearly separated from archive data."""

from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np
from align import make_output_wcs
from astropy.io import fits

ROOT = Path(__file__).resolve().parents[1]


def catalog(case=None):
    """An in-memory SQLite catalog with every migration applied, standing in for D1; `case` closes it."""
    from database import connect

    connection = connect("sqlite::memory:")
    if case is not None:
        case.addCleanup(connection.close)
    for migration in sorted((ROOT / "migrations").glob("*/migration.sql")):
        for statement in migration.read_text().split("--> statement-breakpoint"):
            if statement.strip():
                connection.execute(statement)
    return connection


def configuration():
    return {
        "regions": [
            {
                "id": "synthetic-qa",
                "name": "Synthetic QA Field",
                "ra": 270.0,
                "dec": 66.5607,
                "size_deg": 0.1,
                "pixel_scale_arcsec": 6,
                "collection": "spherex_qr3",
                "start": datetime(2025, 8, 1, tzinfo=UTC),
                "end": datetime(2026, 10, 8, tzinfo=UTC),
                "wavelengths": [{"id": "0.910um", "min_um": 0.9075, "max_um": 0.9125}],
            }
        ],
    }


def observation(index=0, detector="SPHEREx-D1", version=27):
    key = f"qr3/level2/test/l2b-v{version}-2026-222/1/synthetic-{index}.fits"
    return {
        "source_id": f"ivo://irsa.ipac/spherex_qr3_deep?synthetic-{index}/{detector}",
        "observation_id": f"synthetic-{index}",
        "detector": detector,
        "source_url": f"https://irsa.ipac.caltech.edu/ibe/data/spherex/{key}",
        "processing_version": f"l2b-v{version}-2026-222",
        "revision": [version, 2026, 222],
        "observed_at": datetime(2026, 7, 20, 3, tzinfo=UTC) + timedelta(days=index),
        "source_metadata": {
            "synthetic": True,
            "cloud_access": {
                "aws": {
                    "bucket_name": "nasa-irsa-spherex",
                    "key": key,
                    "region": "us-east-1",
                }
            },
        },
    }


def assess(connection, storage, atlas, version, product, directory, cache, counts):
    """Read, cut, and record one source, as the worker does for each product of a region."""
    from atlas_run import prepare_assessment, record_assessment

    assessment = prepare_assessment(storage, atlas, version, product, directory, cache)
    record_assessment(
        connection, version, product, *assessment, counts, fence=lambda batch: None
    )


def make_fits(path, region, observed_at=None, bad=False, source_flag=False, shift=0):
    source_region = {**region, "size_deg": region["size_deg"] * 1.5}
    wcs, shape = make_output_wcs(source_region)
    side = shape[0]
    wcs.wcs.crpix += shift
    y, x = np.indices(shape)
    rng = np.random.default_rng(7)
    data = np.full(shape, 10, dtype=np.float32)
    # A fixed atlas scene; moving the input grid moves every source by the same amount.
    for cx, cy, amplitude in zip(
        rng.uniform(side * 0.3, side * 0.7, 18),
        rng.uniform(side * 0.3, side * 0.7, 18),
        rng.uniform(10, 100, 18),
    ):
        data += amplitude * np.exp(-((x - cx - shift) ** 2 + (y - cy - shift) ** 2) / 3)
    flags = np.zeros(shape, dtype=np.int32)
    if bad:
        flags[: side // 3] = 1
    if source_flag:
        flags[:] = 1 << 21
    header = wcs.to_header()
    header["DATE-OBS"] = (
        (observed_at or observation()["observed_at"]).isoformat().replace("+00:00", "")
    )
    header["BUNIT"] = "MJy/sr"
    for key, value in {
        "WCSAXESW": 2,
        "CRPIX1W": 1.0,
        "CRPIX2W": 1.0,
        "CRVAL1W": 1.0,
        "CRVAL2W": 1.0,
        "CDELT1W": 1.0,
        "CDELT2W": 1.0,
        "CUNIT1W": "um",
        "CUNIT2W": "um",
        "CTYPE1W": "WAVE-TAB",
        "CTYPE2W": "WAVE-TAB",
        "PV1_3W": 1,
        "PV2_3W": 2,
        "PS1_0W": "WCS-WAVE",
        "PS2_0W": "WCS-WAVE",
        "PS1_1W": "VALUES",
        "PS2_1W": "VALUES",
        "PS1_2W": "X",
        "PS2_2W": "Y",
    }.items():
        header[key] = value
    points = np.linspace(1, side, 11)
    values = np.empty((11, 11, 2), dtype=np.float32)
    values[:, :, 0] = 0.91 + (points[None, :] / side - 0.5) * 0.001
    values[:, :, 1] = 0.024
    wave = fits.BinTableHDU.from_columns(
        [
            fits.Column(name="X", format="11D", array=[points]),
            fits.Column(name="Y", format="11D", array=[points]),
            fits.Column(name="VALUES", format="242E", dim="(2,11,11)", array=[values]),
        ],
        name="WCS-WAVE",
    )
    fits.HDUList(
        [
            fits.PrimaryHDU(),
            fits.ImageHDU(data, header=header, name="IMAGE"),
            fits.ImageHDU(flags, name="FLAGS"),
            wave,
        ]
    ).writeto(path, overwrite=True)
    return path


def region_request(
    connection,
    *,
    state="queued",
    parameters=None,
    token=None,
    lease="+90 seconds",
    **fields,
):
    """Insert a region and one request for it; returns the request ID."""
    from uuid import uuid4

    from database import at

    region, request = str(uuid4()), str(uuid4())
    connection.execute(
        "INSERT INTO atlas_regions (id,geometry_hash,geometry) VALUES (?,?,?)",
        (region, region, {"ra": 270.0, "dec": 66.56, "size_deg": 0.1}),
    )
    values = {
        "id": request,
        "region_id": region,
        "request_hash": request,
        "parameters": parameters or {},
        "state": state,
        "lease_token": token,
        **fields,
    }
    columns = ",".join(values)
    expiry = f",{at(lease)}" if token else ""
    connection.execute(
        f"INSERT INTO atlas_region_requests ({columns}{',lease_expires_at' if token else ''}) "
        f"VALUES ({','.join('?' * len(values))}{expiry})",
        tuple(values.values()),
    )
    return request


class MemoryStorage:
    """The private bucket in memory, with the bridge storage client's interface."""

    class Body:
        def __init__(self, data: bytes):
            self.data = data

        def iter_content(self, size):
            for start in range(0, len(self.data), size):
                yield self.data[start : start + size]

        def close(self):
            pass

    def __init__(self):
        self.objects: dict[str, tuple[bytes, str]] = {}

    def put(self, key, body, content_type):
        self.objects[key] = (
            body.read() if hasattr(body, "read") else bytes(body),
            content_type,
        )

    def head(self, key):
        if key not in self.objects:
            return None
        return {"ContentLength": len(self.objects[key][0]), "ETag": None}

    def get(self, key):
        return self.Body(self.objects[key][0]) if key in self.objects else None
