"""Small synthetic observations, clearly separated from archive data."""

from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np
from align import make_output_wcs
from astropy.io import fits

ROOT = Path(__file__).resolve().parents[1]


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
