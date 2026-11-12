"""Known small-body positions that JPL predicts inside a requested region at an exposure time."""

import json
import math
import time
from datetime import UTC, datetime
from queue import Empty, Queue
from threading import Thread
from typing import Any

import numpy as np
import requests
from align import make_output_wcs
from astropy import units as u
from astropy.coordinates import Angle
from astropy.io import fits
from astropy.time import Time
from astropy.wcs import WCS
from config import KNOWN_OBJECT_VMAG_LIMIT

SB_IDENT_URL = "https://ssd-api.jpl.nasa.gov/sb_ident.api"
SB_IDENT_VERSION = "1.1"
SB_IDENT_SOURCE = "NASA/JPL Small-Body Identification API"
MAX_RESPONSE_BYTES = 16 * 1024 * 1024
# Searching beyond the square's half-width covers its corners; pixel filtering trims the rest.
FIELD_MARGIN = 1.5
SPACECRAFT_KEYS = ("X_SC", "Y_SC", "Z_SC", "VX_SC", "VY_SC", "VZ_SC")
FIELDS = {
    "name": "Object name",
    "ra": "Astrometric RA (hh:mm:ss)",
    "dec": "Astrometric Dec (dd mm'ss\")",
    "vmag": "Visual magnitude (V)",
    "ra_rate": 'RA rate ("/h)',
    "dec_rate": 'Dec rate ("/h)',
}
PREDICTION_WARNING = (
    "Known small-body positions are JPL predictions for the exposure time, "
    "not SPHEREx detections."
)


def observation_midpoint(header: fits.Header) -> datetime:
    if header.get("DATE-AVG"):
        return Time(header["DATE-AVG"], scale="utc").to_datetime(timezone=UTC)
    start = Time(header["DATE-OBS"], scale="utc")
    return (start + float(header.get("XPOSURE", 0)) / 2 * u.s).to_datetime(timezone=UTC)


def observer_state(header: fits.Header) -> tuple[str, str]:
    """SPHEREx records its geocentric mid-exposure state; older headers fall back to Earth's center."""
    values = [header.get(key) for key in SPACECRAFT_KEYS]
    if (
        header.get("XYZ_SC_SYSTEM") == "GEOCENTER"
        and header.get("VXYZ_SC_SYSTEM") == "GEOCENTER"
        and all(
            isinstance(value, float | int)
            and not isinstance(value, bool)
            and math.isfinite(value)
            for value in values
        )
    ):
        return ",".join(repr(float(value)) for value in values), "spacecraft"
    return "0,0,0", "geocenter"


def sexagesimal(value: float, hours: bool) -> str:
    angle = Angle(value, unit=u.deg)
    if hours:
        text = angle.wrap_at(360 * u.deg).to_string(
            unit=u.hourangle, sep="-", precision=2, pad=True
        )
        return "00-00-00.00" if text.startswith("24") else text
    text = angle.to_string(unit=u.deg, sep="-", precision=2, pad=True, alwayssign=True)
    # The API spells a negative declination with a leading M.
    return "M" + text[1:] if text.startswith("-") else text[1:]


def request_json(params: dict[str, str], read_timeout: float = 300) -> dict[str, Any]:
    """Bound the whole lookup, including retries and a trickling response body."""
    deadline = time.monotonic() + read_timeout
    result: Queue = Queue(maxsize=1)

    def fetch() -> None:
        try:
            result.put((True, fetch_json(params, deadline)))
        except Exception as error:  # noqa: BLE001 - propagate worker exceptions through the queue
            result.put((False, error))

    # The detector subprocess owns this daemon; a timed-out read cannot delay publication.
    Thread(target=fetch, daemon=True).start()
    try:
        success, value = result.get(timeout=max(0, deadline - time.monotonic()))
    except Empty:
        raise requests.Timeout("JPL lookup reached its total time limit") from None
    if not success:
        raise value
    return value


def fetch_json(params: dict[str, str], deadline: float) -> dict[str, Any]:
    for attempt in range(3):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise requests.Timeout("JPL lookup reached its total time limit")
        try:
            with requests.get(
                SB_IDENT_URL,
                params=params,
                stream=True,
                timeout=(min(15, remaining), remaining),
                allow_redirects=False,
            ) as response:
                if response.status_code in (429, 500, 502, 503, 504) and attempt < 2:
                    time.sleep(min(2**attempt, max(0, deadline - time.monotonic())))
                    continue
                response.raise_for_status()
                if 300 <= response.status_code < 400:
                    raise ValueError("JPL redirects are not allowed")
                chunks = []
                total = 0
                for chunk in response.iter_content(1 << 20):
                    if time.monotonic() >= deadline:
                        raise requests.Timeout(
                            "JPL lookup reached its total time limit"
                        )
                    total += len(chunk)
                    if total > MAX_RESPONSE_BYTES:
                        raise ValueError("JPL response exceeds the size limit")
                    chunks.append(chunk)
                return json.loads(b"".join(chunks))
        except (
            requests.Timeout,
            requests.ConnectionError,
            requests.exceptions.ChunkedEncodingError,
        ):
            if attempt == 2:
                raise
            time.sleep(min(2**attempt, max(0, deadline - time.monotonic())))
    raise RuntimeError("JPL small-body identification failed")


def parse_objects(
    payload: dict[str, Any], wcs: WCS, shape: tuple[int, int]
) -> list[dict[str, Any]]:
    if payload.get("signature", {}).get("version") != SB_IDENT_VERSION:
        raise ValueError("Unsupported JPL small-body identification response")
    count = payload.get("n_second_pass")
    if count is None and payload.get("warning") == "no matching records":
        return []
    if type(count) is not int or count < 0:
        raise ValueError("JPL response is missing its object count")
    if count == 0:
        return []
    fields = payload.get("fields_second")
    rows = payload.get("data_second_pass")
    if not isinstance(fields, list) or not isinstance(rows, list) or len(rows) != count:
        raise ValueError("JPL response rows do not match their fields")
    columns = {
        key: fields.index(name) for key, name in FIELDS.items() if name in fields
    }
    if not {"name", "ra", "dec", "vmag"} <= columns.keys():
        raise ValueError("JPL response is missing required fields")
    objects = []
    for row in rows:
        ra = Angle(row[columns["ra"]], unit=u.hourangle).deg
        dec = Angle(
            row[columns["dec"]].replace("'", " ").replace('"', " "), unit=u.deg
        ).deg
        x, y = (float(value) for value in wcs.all_world2pix(ra, dec, 0))
        if not (-0.5 <= x < shape[1] - 0.5 and -0.5 <= y < shape[0] - 0.5):
            continue
        rates = {
            f"{key}_arcsec_h": float(row[columns[key]]) if key in columns else None
            for key in ("ra_rate", "dec_rate")
        }
        objects.append(
            {
                "name": str(row[columns["name"]]),
                "ra": round(ra, 6),
                "dec": round(dec, 6),
                "x": round(x, 2),
                "y": round(y, 2),
                "vmag": float(row[columns["vmag"]]),
                **rates,
            }
        )
    return sorted(objects, key=lambda item: (item["vmag"], item["name"]))


def mark_coverage(objects: list[dict[str, Any]], valid: np.ndarray) -> None:
    """Flag predictions whose nearest output pixel holds valid data in this frame."""
    for item in objects:
        x = min(max(round(item["x"]), 0), valid.shape[1] - 1)
        y = min(max(round(item["y"]), 0), valid.shape[0] - 1)
        item["covered"] = bool(valid[y, x])


def header_from_cards(cards: list[list[Any]]) -> fits.Header:
    """Rebuild the keywords the lookup needs from the cards stored with a source assessment."""
    header = fits.Header()
    wanted = {"DATE-AVG", "DATE-OBS", "XPOSURE", "XYZ_SC_SYSTEM", "VXYZ_SC_SYSTEM"}
    wanted.update(SPACECRAFT_KEYS)
    for keyword, value, _comment in cards:
        if keyword in wanted and keyword not in header:
            header[keyword] = value
    return header


def predict_known_objects(
    header: fits.Header, region: dict, read_timeout: float = 300
) -> dict[str, Any]:
    """Return predicted positions on the region's output grid, origin at the lower-left pixel."""
    observed_at = observation_midpoint(header)
    xobs, observer = observer_state(header)
    wcs, shape = make_output_wcs(region)
    half = region["size_deg"] / 2 * FIELD_MARGIN
    ra_half = min(
        180.0,
        half / max(math.cos(math.radians(min(89.9, abs(region["dec"]) + half))), 1e-3),
    )
    payload = request_json(
        {
            "obs-time": f"{Time(observed_at).utc.jd:.6f}",
            "xobs": xobs,
            "fov-ra-center": sexagesimal(region["ra"], hours=True),
            "fov-dec-center": sexagesimal(region["dec"], hours=False),
            "fov-ra-hwidth": f"{ra_half:.4f}",
            "fov-dec-hwidth": f"{half:.4f}",
            "two-pass": "true",
            "suppress-first-pass": "true",
            "vmag-lim": str(KNOWN_OBJECT_VMAG_LIMIT),
        },
        read_timeout,
    )
    return {
        "source": SB_IDENT_SOURCE,
        "observer": observer,
        "predicted_at": observed_at.isoformat(),
        "vmag_limit": KNOWN_OBJECT_VMAG_LIMIT,
        "objects": parse_objects(payload, wcs, shape),
    }
