"""Publish a SYNTHETIC moving-object region to local services and run candidate detection on it.

This is demo and QA data only: stars and a mover drawn by the test fixtures, not SPHEREx observations.
It refuses to run unless the database and storage are local.
"""

import os
import sys
import tempfile
from datetime import date
from pathlib import Path
from urllib.parse import urlparse
from uuid import NAMESPACE_URL, uuid5

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tests"))

from astropy.io import fits
from database import connect, save_row
from detect_candidates import detect_grid
from logger import get_logger
from process import save_aligned
from publish import publish_products, storage_client
from render_preview import brightness_scale, render_preview
from test_candidates import REGION, scene

logger = get_logger("seed_demo")
LOCAL_HOSTS = {"127.0.0.1", "localhost"}
GRID_ID = "demo-synthetic-grid"


def require_local() -> None:
    for name in ("DATABASE_URL", "AWS_ENDPOINT_URL_S3"):
        host = urlparse(os.environ[name]).hostname
        if host not in LOCAL_HOSTS:
            raise SystemExit(f"{name} must be local; refusing to seed synthetic data into {host}")


def main() -> int:
    require_local()
    region = {
        **REGION,
        "id": "demo-synthetic",
        "name": "Demo (synthetic) moving object",
        "collection": "spherex_qr3",
        "order": 99,
        "end_date": date(2026, 8, 7),
    }
    wavelength = {"id": "0.75-1.15um", "grid_id": GRID_ID, "order": 0}
    frames = scene()
    scale = brightness_scale([frame.image for frame in frames])
    storage = storage_client()
    with connect(os.environ["DATABASE_URL"]) as connection:
        with tempfile.TemporaryDirectory() as work:
            for index, frame in enumerate(frames):
                directory = Path(work) / str(index)
                directory.mkdir()
                product = {
                    "id": str(uuid5(NAMESPACE_URL, f"tekong/demo/{index}")),
                    "observed_at": frame.observed_at,
                    "observation_id": f"synthetic-{index}",
                    "source_id": f"synthetic-demo-{index}/D1",
                    "detector": "SPHEREx-D1",
                    "source_url": f"https://irsa.ipac.caltech.edu/synthetic-demo/{index}",
                    "processing_version": "synthetic",
                    "revision": [1, 0, 0],
                }
                aligned = save_aligned(
                    {
                        "image": frame.image,
                        "wavelength": frame.wavelength,
                        "bandwidth": frame.bandwidth,
                        "wcs": frame.wcs,
                        "observed_at": frame.observed_at,
                    },
                    directory / "aligned.fits",
                )
                source = directory / "source.fits"
                header = frame.wcs.to_header()
                flags = np.where(frame.retained_flags, 1 << 1, 0).astype(np.int32)
                fits.HDUList(
                    [
                        fits.PrimaryHDU(),
                        fits.ImageHDU(frame.image, header=header, name="IMAGE"),
                        fits.ImageHDU(flags, name="FLAGS"),
                    ]
                ).writeto(source)
                preview = render_preview(frame.image, scale, directory)
                keys = publish_products(
                    storage,
                    product,
                    wavelength,
                    {"source": source, "aligned": aligned, "preview": preview},
                )
                height, width = frame.image.shape
                metadata = {
                    "region": {
                        key: region[key]
                        for key in ("id", "name", "ra", "dec", "size_deg", "pixel_scale_arcsec", "order")
                    },
                    "image": {
                        "width": width,
                        "height": height,
                        "crpix": frame.wcs.wcs.crpix.tolist(),
                        "crval": frame.wcs.wcs.crval.tolist(),
                        "cdelt": frame.wcs.wcs.cdelt.tolist(),
                        "projection": "TAN",
                        "origin": "lower",
                    },
                    "wavelength_um": 1.0 + 0.01 * index,
                    "bandwidth_um": 0.02,
                    "ra_range": [float(region["ra"]) - 0.2, float(region["ra"]) + 0.2],
                    "dec_range": [float(region["dec"]) - 0.2, float(region["dec"]) + 0.2],
                    "quality": {
                        "valid_fraction": 1.0,
                        "registration_shift_pixels": list(frame.shift),
                        "registration_reference": "anchor-coverage",
                        "reference_id": str(uuid5(NAMESPACE_URL, "tekong/demo/0")),
                        "registration_order": index,
                    },
                    "display_scale": scale,
                    "warnings": ["SYNTHETIC demo data. Not a SPHEREx observation."],
                    "known_objects": {
                        "source": "Synthetic demo",
                        "observer": "geocenter",
                        "predicted_at": frame.observed_at.isoformat(),
                        "vmag_limit": 19.0,
                        "objects": frame.known_objects,
                    },
                }
                save_row(connection, product, region, wavelength, metadata, keys=keys)
                logger.info("Seeded synthetic frame %s/%s", index + 1, len(frames))
            outcome = detect_grid(connection, storage, region, wavelength, Path(work) / "detect", force=True)
    logger.info("Candidate detection: %s", outcome)
    return 1 if outcome.get("candidates_failed") else 0


if __name__ == "__main__":
    sys.exit(main())
