"""Shared scientific processing version and quality threshold."""

import json
import re
from pathlib import Path

PROCESSING = json.loads(Path(__file__).with_name("processing-version.json").read_text())
PIPELINE_VERSION = PROCESSING["version"]
COLLECTIONS = tuple(PROCESSING["collections"])
WAVELENGTHS = PROCESSING["wavelengths"]
QUALITY_LIMIT = 10.0


def wavelength_limits(freq):
    if not isinstance(freq, str):
        raise TypeError("Invalid wavelength range")
    if freq in WAVELENGTHS:
        return WAVELENGTHS[freq]
    match = re.fullmatch(r"(\d\.\d{3})-(\d\.\d{3})um", freq, flags=re.ASCII)
    if match:
        low, high = map(float, match.groups())
        if 0.75 <= low < high <= 5:
            return [low, high]
    raise ValueError("Invalid wavelength range")


# Candidate detection (ADR 0054). All thresholds are starting values to tune on real frames.
DETECTION_VERSION = PROCESSING["candidate_version"]
DETECTION_MAX_FRAMES = 150  # bounds memory and linking time in one container
DETECTION_TIME_LIMIT = 600  # seconds for extraction and linking inside one attempt
DETECTION_TIME_RESERVE = 120  # seconds kept for publishing the generation
EVIDENCE_TIME_LIMIT = 180  # independent allowance after linking and known-object lookup
KNOWN_OBJECT_VMAG_LIMIT = 19.0
KNOWN_LOOKUP_MAX_FRAMES = 12  # JPL lookups per run; one took about 27 s in 2026
KNOWN_LOOKUP_TIME_LIMIT = 240  # seconds for all JPL lookups of one run
KNOWN_LOOKUP_READ_TIMEOUT = 90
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
LINK_SEED_LIMIT = 200_000  # stop allocating pairs, then cluster this bounded sample
MOTION_MIN_SIGNIFICANCE = 3.0
MOTION_FALSE_ALARM = (
    0.01  # nominal Gaussian-noise screen; not a calibrated discovery probability
)
KNOWN_MATCH_FRACTION = 2 / 3
KNOWN_MATCH_FLOOR_ARCSEC = (
    6.2  # JPL position uncertainty is not published; use one pixel
)
COMMON_MOTION_MIN_TRACKS = 5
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
