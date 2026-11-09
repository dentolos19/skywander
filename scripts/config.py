"""Developer-defined atlas regions and stable processing identities."""

import hashlib
import json
import math
import re
import tomllib
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5

PIPELINE_VERSION = "4"
QUALITY_LIMIT = 10.0
COVERAGE_MIN = 0.9
REGISTRATION_LIMIT = 0.5
WAVELENGTH_GROUP_LIMIT_UM = 0.005
# Moving-object frames keep each whole exposure; D4, the widest detector band, spans 1.4 um.
MOVING_WAVELENGTH_GROUP_LIMIT_UM = 1.5
# SPHEREx sweeps across a moving-object region, so most exposures cover only part of it.
MOVING_COVERAGE_MIN = 0.25
# Registration compares a frame with sky already covered by earlier accepted frames.
MOVING_OVERLAP_MIN = 0.1
# OVERFLOW (1) marks >=5% nonlinearity in bright cores and OUTLIER (19) can mark a source absent
# from the static sky; masking them removes the moving object itself.
MOVING_RETAINED_FLAG_BITS = (1, 19)
KNOWN_OBJECT_VMAG_LIMIT = 19.0

# Candidate detection (ADR 0035). All thresholds are starting values to tune on real frames.
DETECTION_VERSION = "1.0.0"
DETECTION_BACKGROUND_BOX = 32  # pixels per coarse background cell
DETECTION_SNR_PEAK = 5.0
DETECTION_SNR_REGION = 2.5
DETECTION_VALID_APERTURE_MIN = 0.8  # valid fraction in the 5x5 aperture
DETECTION_MIN_SIGMA_PIXELS = 0.05  # floor on centroid uncertainty
DETECTION_BRIGHT_STAR_SNR = 20.0  # sources used to measure the frame PSF
DETECTION_REGISTRATION_SIGMA_PIXELS = (
    0.25  # prior registration error before measurement
)
DETECTION_SATURATED_SIGMA_FACTOR = 2.0  # inflate centroid error of OVERFLOW detections
STATIONARY_RADIUS_SIGMA = 1.5
STATIONARY_MIN_FRAMES = 3
STATIONARY_MIN_FRACTION = 0.5
LINK_GATE_SIGMA = 3.0
LINK_MAX_RATE_ARCSEC_HR = 300.0
LINK_MIN_DETECTIONS = 3
LINK_CHI2_DOF_MAX = 3.0
LINK_SEED_LIMIT = 200_000  # beyond this, cluster seed velocities with HDBSCAN
LINK_SEED_FRAME_GAP = 2
MOTION_MIN_SIGNIFICANCE = 3.0
KNOWN_MATCH_FRACTION = 2 / 3
KNOWN_MATCH_FLOOR_ARCSEC = (
    6.2  # JPL position uncertainty is not published; use one pixel
)
COMMON_MOTION_MIN_TRACKS = 5
COMMON_MOTION_TOLERANCE_ARCSEC_HR = 1.0
ARTIFACT_FLAG_FRACTION = 0.5
ARTIFACT_EDGE_PIXELS = 3.0
ARTIFACT_COMPACTNESS_RANGE = (0.5, 2.0)
PRIORITY_HIGH_SIGNIFICANCE = 10.0
PRIORITY_HIGH_CHI2_DOF = 2.0
PRIORITY_HIGH_DETECTIONS = 4
PRIORITY_HIGH_TOP_FRACTION = 0.10
RANKER_DEFAULT = "iforest"
RANKER_SEEDS = 5
FLAG_OVERFLOW_BIT = 1
FLAG_OUTLIER_BIT = 19


def fingerprint(region, wavelength):
    geometry = {
        key: region[key]
        for key in ("id", "ra", "dec", "size_deg", "pixel_scale_arcsec", "collection")
    }
    wavelength = {key: wavelength[key] for key in ("id", "min_um", "max_um")}
    rules = {
        "quality_limit": QUALITY_LIMIT,
        "coverage_min": COVERAGE_MIN,
        "registration_limit": REGISTRATION_LIMIT,
    }
    identity = [PIPELINE_VERSION, geometry, wavelength, rules]
    if region.get("moving_objects"):
        # Moving-object frames use partial-coverage rules and include known-object predictions.
        identity.append(
            {
                "registration_version": 3,
                "coverage_min": MOVING_COVERAGE_MIN,
                "overlap_min": MOVING_OVERLAP_MIN,
                "retained_flag_bits": list(MOVING_RETAINED_FLAG_BITS),
                "known_object_vmag_limit": KNOWN_OBJECT_VMAG_LIMIT,
            }
        )
    return hashlib.sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()[
        :24
    ]


def dataset_id(grid_id, product):
    return str(
        uuid5(
            NAMESPACE_URL,
            f"tekong/{grid_id}/{product['source_id']}/{product['processing_version']}",
        )
    )


def load_config(path=None, now=None):
    path = path or Path(__file__).with_name("config.toml")
    now = now or datetime.now(UTC)
    with open(path, "rb") as file:
        config = tomllib.load(file)
    if (
        type(config.get("max_products")) is not int
        or not 1 <= config["max_products"] <= 100
    ):
        raise ValueError("max_products must be an integer from 1 to 100")
    regions = config.get("regions", [])
    if not regions:
        raise ValueError("Configure at least one region")
    ids = set()
    definitions = [*regions, *([config["atlas"]] if "atlas" in config else [])]
    for order, region in enumerate(definitions):
        if (
            not re.fullmatch(r"[\w.-]{1,64}", region.get("id", ""))
            or region["id"] in ids
        ):
            raise ValueError("Region IDs must be unique path-safe names")
        ids.add(region["id"])
        if not isinstance(region.get("name"), str) or not region["name"]:
            raise ValueError("Each region requires a name")
        size_limit = 3 if region is config.get("atlas") else 1
        for key, lower, upper in (
            ("ra", 0, 360),
            ("dec", -90, 90),
            ("size_deg", 0, size_limit),
            ("pixel_scale_arcsec", 0, 60),
        ):
            value = region.get(key)
            if (
                type(value) not in (int, float)
                or not math.isfinite(value)
                or not lower <= value <= upper
            ):
                raise ValueError(f"Invalid {key} in {region['id']}")
        if (
            region["ra"] == 360
            or region["size_deg"] == 0
            or region["pixel_scale_arcsec"] == 0
        ):
            raise ValueError(
                "RA must be below 360; field size and pixel scale must be positive"
            )
        side = round(region["size_deg"] * 3600 / region["pixel_scale_arcsec"])
        if not 8 <= side <= 2048:
            raise ValueError("Output grid must be between 8 and 2048 pixels per side")
        if region.get("collection") not in ("spherex_qr3", "spherex_qr3_deep"):
            raise ValueError("Only SPHEREx QR3 collections are supported")
        moving = region.get("moving_objects", False)
        if type(moving) is not bool or (moving and region is config.get("atlas")):
            raise ValueError("moving_objects must be a boolean on a region")
        group_limit = (
            MOVING_WAVELENGTH_GROUP_LIMIT_UM if moving else WAVELENGTH_GROUP_LIMIT_UM
        )
        for key in ("start_date", "end_date"):
            value = region.get(key)
            if value is not None and type(value) is not date:
                raise ValueError(f"{key} must be a TOML date")
        if not region.get("start_date"):
            raise ValueError("start_date is required")
        region["start"] = datetime.combine(region["start_date"], time.min, UTC)
        end = region.get("end_date")
        # An explicit end date includes that whole UTC observation day.
        region["end"] = (
            min(datetime.combine(end, time.min, UTC) + timedelta(days=1), now)
            if end
            else now
        )
        if region["end"] <= region["start"]:
            raise ValueError("Date range must include observations before the run time")
        wavelength_ids = set()
        if not region.get("wavelengths"):
            raise ValueError("Configure at least one wavelength group")
        for wavelength_order, wavelength in enumerate(region["wavelengths"]):
            key = wavelength.get("id", "")
            if not re.fullmatch(r"[\w.-]{1,64}", key) or key in wavelength_ids:
                raise ValueError("Wavelength IDs must be unique path-safe names")
            wavelength_ids.add(key)
            bounds = [wavelength.get("min_um"), wavelength.get("max_um")]
            if any(type(v) not in (int, float) or not math.isfinite(v) for v in bounds):
                raise ValueError("Wavelength bounds must be finite numbers")
            if (
                not 0.75 <= bounds[0] < bounds[1] <= 5.1
                or bounds[1] - bounds[0] > group_limit + 1e-8
            ):
                raise ValueError(
                    f"Wavelength groups in {region['id']} must span at most {group_limit} micrometers within 0.75–5.1"
                )
            wavelength["grid_id"] = fingerprint(region, wavelength)
            wavelength["order"] = wavelength_order
        region["order"] = order
    if "atlas" in config:
        cells = config["atlas"].get("cells", [])
        cell_ids = {config["atlas"]["id"]}
        for cell in cells:
            if (
                not re.fullmatch(r"[\w.-]{1,48}", cell.get("id", ""))
                or cell["id"] in cell_ids
            ):
                raise ValueError("Atlas cell IDs must be unique path-safe names")
            cell_ids.add(cell["id"])
            for key, lower, upper in (("ra", 0, 360), ("dec", -90, 90)):
                if (
                    type(cell.get(key)) not in (int, float)
                    or not math.isfinite(cell[key])
                    or not lower <= cell[key] <= upper
                ):
                    raise ValueError("Invalid atlas cell coordinates")
            if cell["ra"] == 360:
                raise ValueError("RA must be below 360")
    return config
