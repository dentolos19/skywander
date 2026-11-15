"""Stage D: rule-based validation, status, priority and evidence for each moving track."""

import hashlib
import itertools
from dataclasses import dataclass
from datetime import datetime
from typing import Any

import numpy as np
from anomaly_detection import RANKERS
from config import (
    ARTIFACT_COMPACTNESS_RANGE,
    ARTIFACT_EDGE_PIXELS,
    ARTIFACT_FLAG_FRACTION,
    COMMON_MOTION_MIN_TRACKS,
    DETECTION_MIN_SIGMA_PIXELS,
    DETECTION_VALID_APERTURE_MIN,
    DETECTION_VERSION,
    KNOWN_MATCH_FLOOR_ARCSEC,
    KNOWN_MATCH_FRACTION,
    LINK_CHI2_DOF_MAX,
    LINK_GATE_SIGMA,
    LINK_MIN_DETECTIONS,
    MOTION_FALSE_ALARM,
    MOTION_MIN_SIGNIFICANCE,
    PRIORITY_HIGH_CHI2_DOF,
    PRIORITY_HIGH_DETECTIONS,
    PRIORITY_HIGH_SIGNIFICANCE,
    PRIORITY_HIGH_TOP_FRACTION,
    STATIONARY_RADIUS_SIGMA,
)
from scipy.spatial import KDTree
from source_detection import Detection, FrameData
from track_association import (
    Linked,
    TangentPlane,
    Track,
    _distinct_times,
    predict,
)

STATUSES = (
    "insufficient_evidence",
    "artifact_suspect",
    "known_object_match",
    "eligible_for_review",
)
PRIORITIES = ("high", "medium", "low")
POSITION_BIN_PIXELS = 2.0
VELOCITY_BIN_ARCSEC_HR = 5.0
PREDICTION_NEIGHBOURHOOD_ARCSEC = 30.0
ALGORITHM_MAJOR = DETECTION_VERSION.split(".")[0]


@dataclass
class Context:
    region_id: str
    grid_id: str
    ranker: str
    run_id: str
    reference_epoch: datetime
    start: datetime  # time of the first frame, the zero of Linked.times_hr
    plane: TangentPlane
    frames: list[FrameData]


def candidate_key(
    region_id: str,
    grid_id: str,
    east: float,
    north: float,
    vx: float,
    vy: float,
    scale: float,
) -> str:
    """Stable across reruns of the same data: grid, coarse reference-epoch position and velocity."""
    cell = POSITION_BIN_PIXELS * scale
    parts = [
        region_id,
        grid_id,
        round(east / cell),
        round(north / cell),
        round(vx / VELOCITY_BIN_ARCSEC_HR),
        round(vy / VELOCITY_BIN_ARCSEC_HR),
        ALGORITHM_MAJOR,
    ]
    return hashlib.sha256("|".join(str(p) for p in parts).encode()).hexdigest()[:16]


def _rule(
    name: str, passed: bool, value: Any = None, detail: str = "", hard: bool = True
) -> dict[str, Any]:
    return {
        "rule": name,
        "passed": bool(passed),
        "value": value,
        "detail": detail,
        "hard": hard,
    }


def common_motion(linked: Linked, indices: list[int]) -> set[int]:
    """Many tracks sharing one velocity are residual misregistration, not objects."""
    usable = [
        i
        for i in indices
        if linked.tracks[i].fit["motion_significance"] >= MOTION_MIN_SIGNIFICANCE
    ]
    baseline = float(np.ptp(linked.times_hr)) if len(linked.times_hr) else 0
    floor = (
        DETECTION_MIN_SIGMA_PIXELS * linked.pixel_scale_arcsec / baseline
        if baseline > 0
        else 0.0
    )
    flagged: set[int] = set()
    for i in usable:
        fit_i = linked.tracks[i].fit
        close = [
            j
            for j in usable
            if np.hypot(
                fit_i["vx"] - linked.tracks[j].fit["vx"],
                fit_i["vy"] - linked.tracks[j].fit["vy"],
            )
            <= max(
                floor,
                LINK_GATE_SIGMA
                * np.hypot(fit_i["sigma_v"], linked.tracks[j].fit["sigma_v"]),
            )
        ]
        if len(close) >= COMMON_MOTION_MIN_TRACKS:
            flagged.update(close)
    return flagged


def known_object_match(
    linked: Linked, track: Track, context: Context
) -> dict[str, Any]:
    """Count how many detections lie near one known object's predicted position."""
    hits: dict[str, list[float]] = {}
    checked = 0
    for member in track.members:
        d = linked.detections[member]
        checked += context.frames[d.frame].known_checked
        objects = context.frames[d.frame].known_objects
        if not objects:
            continue
        east, north = context.plane.to_offsets(
            np.array([o["ra"] for o in objects]), np.array([o["dec"] for o in objects])
        )
        tolerance = max(LINK_GATE_SIGMA * d.sigma_arcsec, KNOWN_MATCH_FLOOR_ARCSEC)
        for obj, e, n in zip(objects, east, north, strict=True):
            distance = float(np.hypot(d.east - e, d.north - n))
            if distance <= tolerance:
                hits.setdefault(obj["name"], []).append(distance)
    total = len(track.members)
    if not hits:
        return {
            "name": None,
            "matched": 0,
            "median_offset_arcsec": None,
            "checked": checked,
            "check": "no_match" if checked == total else "not_completed",
        }
    name, offsets = max(
        hits.items(), key=lambda item: (len(item[1]), -np.median(item[1]))
    )
    # Only a lookup for every detected exposure can confirm or exclude a match.
    if checked < total:
        check = "not_completed"
    elif len(offsets) >= KNOWN_MATCH_FRACTION * total:
        check = "matched"
    else:
        check = "no_match"
    return {
        "name": name,
        "matched": len(offsets),
        "median_offset_arcsec": round(float(np.median(offsets)), 2),
        "checked": checked,
        "check": check,
    }


def _band_overlap(a: Detection, b: Detection) -> bool:
    if not np.isfinite(
        [a.wavelength_um, a.bandwidth_um, b.wavelength_um, b.bandwidth_um]
    ).all():
        return False
    return (
        abs(a.wavelength_um - b.wavelength_um) < (a.bandwidth_um + b.bandwidth_um) / 2
    )


def spectral_motion(linked: Linked, members: list[Detection], context: Context) -> dict:
    """Fit shared velocity with a separate positional intercept for each detector band."""
    bands = []
    for d in members:
        detector = context.frames[d.frame].detector
        if detector is None:
            if not np.isfinite(d.wavelength_um):
                return {
                    "groups": 0,
                    "significance": 0.0,
                    "chi2_dof": None,
                    "constrained": False,
                }
            detector = (
                int(np.searchsorted([1.1, 1.63, 2.42, 3.83, 4.42], d.wavelength_um)) + 1
            )
        bands.append(detector)
    groups = np.asarray(bands)
    times = linked.times_hr[[d.frame for d in members]]
    positions = np.array([[d.east, d.north] for d in members])
    weights = 1 / np.array([d.sigma_arcsec for d in members]) ** 2
    centered = positions.copy()
    delta = times.copy()
    for group in np.unique(groups):
        selected = groups == group
        delta[selected] -= np.average(times[selected], weights=weights[selected])
        centered[selected] -= np.average(
            positions[selected], axis=0, weights=weights[selected]
        )
    spread = float(np.sum(weights * delta**2))
    count = len(np.unique(groups))
    dof = 2 * len(members) - 2 * count - 2
    if spread <= 0 or dof < 2:
        return {
            "groups": count,
            "significance": 0.0,
            "chi2_dof": None,
            "constrained": False,
        }
    velocity = np.sum((weights * delta)[:, None] * centered, axis=0) / spread
    residuals = centered - delta[:, None] * velocity
    chi2 = float(np.sum(weights[:, None] * residuals**2) / dof)
    return {
        "groups": count,
        "significance": float(np.linalg.norm(velocity) * np.sqrt(spread)),
        "chi2_dof": chi2,
        "constrained": True,
    }


def stationary_counterparts(linked: Linked, indices: list[int]) -> dict[int, int]:
    """Count track positions also occupied when the fitted mover should be elsewhere."""
    if not linked.detections:
        return {}
    points = np.array([[d.east, d.north] for d in linked.detections])
    tree = KDTree(points)
    largest_sigma = max(d.sigma_arcsec for d in linked.detections)
    counts = {}
    for index in indices:
        track = linked.tracks[index]
        repeated = 0
        for member in track.members:
            d = linked.detections[member]
            radius = STATIONARY_RADIUS_SIGMA * np.hypot(d.sigma_arcsec, largest_sigma)
            for neighbour in tree.query_ball_point(points[member], radius):
                other = linked.detections[neighbour]
                delta = abs(linked.times_hr[other.frame] - linked.times_hr[d.frame])
                uncertainty = np.hypot(d.sigma_arcsec, other.sigma_arcsec)
                if (
                    delta > 0
                    and _band_overlap(d, other)
                    and np.linalg.norm(points[member] - points[neighbour])
                    <= STATIONARY_RADIUS_SIGMA * uncertainty
                    and track.fit["speed"] * delta
                    > max(2 * linked.pixel_scale_arcsec, LINK_GATE_SIGMA * uncertainty)
                ):
                    repeated += 1
                    break
        counts[index] = repeated
    return counts


def evaluate_rules(
    linked: Linked,
    track: Track,
    features: dict[str, float],
    context: Context,
    common: bool,
    match: dict[str, Any],
    counterparts: int = 0,
) -> list[dict[str, Any]]:
    members = [linked.detections[i] for i in track.members]
    members.sort(key=lambda d: linked.times_hr[d.frame])
    n = len(members)
    distinct = _distinct_times(linked.detections, track.members, linked.times_hr)
    significance = track.fit["motion_significance"]
    compactness = features["mean_compact"]
    low, high = ARTIFACT_COMPACTNESS_RANGE
    edge = float(np.median([d.edge_distance for d in members]))
    artifact_reasons = []
    if features["flag_fraction"] >= ARTIFACT_FLAG_FRACTION:
        artifact_reasons.append("most detections touch OVERFLOW/OUTLIER pixels")
    if not low <= compactness <= high:
        artifact_reasons.append("compactness differs from that frame's stars")
    if edge < ARTIFACT_EDGE_PIXELS:
        artifact_reasons.append("detections lie at a frame edge")
    spectral = spectral_motion(linked, members, context)
    pairs = list(itertools.pairwise(members))
    overlap = float(np.mean([_band_overlap(a, b) for a, b in pairs])) if pairs else 0.0
    registration = float(
        max(linked.registration_sigma_arcsec[d.frame] for d in members)
    )
    trials = max(linked.seeds, 1)
    # shortcut: This radial Gaussian screen omits adaptive selection and systematics; calibrate with labeled survey controls.
    threshold = max(
        MOTION_MIN_SIGNIFICANCE, float(np.sqrt(2 * np.log(trials / MOTION_FALSE_ALARM)))
    )
    rules = [
        _rule(
            "observation_quality",
            True,
            None,
            "Every frame passed the source quality checks; flagged pixels are masked.",
        ),
        _rule(
            "registration",
            True,
            round(registration, 2),
            "Residual frame-to-frame scatter of stationary sources in arcsec; included in every position error.",
        ),
        _rule(
            "valid_coverage",
            min(d.valid_fraction for d in members) >= DETECTION_VALID_APERTURE_MIN,
            round(min(d.valid_fraction for d in members), 2),
        ),
        _rule(
            "detection_count",
            n >= LINK_MIN_DETECTIONS and distinct >= LINK_MIN_DETECTIONS,
            n,
        ),
        _rule(
            "centroid_quality",
            all(d.centroid_valid for d in members),
            max((d.fit_chi2 for d in members if d.fit_chi2 is not None), default=None),
            "Pixel-integrated Gaussian centroid fits must converge without boundary solutions and have acceptable residuals; this is not calibrated ePSF astrometry.",
        ),
        _rule(
            "motion_significance",
            significance >= MOTION_MIN_SIGNIFICANCE,
            round(significance, 1),
            "Fitted speed over its uncertainty, including registration error.",
        ),
        _rule(
            "search_significance",
            significance >= threshold,
            round(threshold, 2),
            f"Requires {threshold:.2f} sigma after a nominal {trials}-seed noise screen. This is not a calibrated false-discovery probability.",
        ),
        _rule(
            "motion_consistency",
            track.fit["chi2_dof"] <= LINK_CHI2_DOF_MAX,
            round(track.fit["chi2_dof"], 2),
        ),
        _rule(
            "artifact_screening",
            not artifact_reasons,
            round(features["flag_fraction"], 2),
            "; ".join(artifact_reasons),
        ),
        _rule(
            "common_motion",
            not common,
            None,
            "Several tracks share this velocity, which suggests residual misregistration."
            if common
            else "",
        ),
        _rule(
            "stationary_counterparts",
            counterparts < max(2, int(np.ceil(n / 2))),
            counterparts,
            "Track positions also detected at other times, in overlapping bands, while the fitted mover is more than two pixels away. Repeated stationary counterparts suggest a chain of different stars.",
        ),
        _rule(
            "known_object_match",
            match["check"] == "matched",
            match["median_offset_arcsec"],
            {
                "matched": f"Matches the JPL prediction for {match['name']}.",
                "no_match": "No known small body brighter than the lookup limit is predicted along this track.",
                "not_completed": f"Known-object check not completed ({match['checked']} of {n} exposures checked).",
            }[match["check"]],
            hard=False,
        ),
        _rule(
            "wavelength_compatibility",
            spectral["constrained"]
            and spectral["significance"] >= MOTION_MIN_SIGNIFICANCE
            and spectral["chi2_dof"] <= LINK_CHI2_DOF_MAX,
            round(spectral["significance"], 2),
            f"Motion after allowing independent position offsets for {spectral['groups']} detector bands. "
            + (
                "No independent motion constraint; wavelength and time may be confounded."
                if not spectral["constrained"]
                else f"Residual chi2/dof {spectral['chi2_dof']:.2f}; adjacent-band overlap {overlap:.0%}."
            ),
        ),
    ]
    return rules


def decide(rules: list[dict[str, Any]]) -> str:
    """The first rule family that applies sets the status."""
    by_name = {r["rule"]: r for r in rules}
    if not all(
        by_name[name]["passed"]
        for name in (
            "valid_coverage",
            "detection_count",
            "motion_significance",
            "motion_consistency",
            "centroid_quality",
            "search_significance",
            "wavelength_compatibility",
        )
    ):
        return "insufficient_evidence"
    if not (
        by_name["artifact_screening"]["passed"]
        and by_name["common_motion"]["passed"]
        and by_name["stationary_counterparts"]["passed"]
    ):
        return "artifact_suspect"
    if by_name["known_object_match"]["passed"]:
        return "known_object_match"
    return "eligible_for_review"


def soft_warnings(features: dict[str, float]) -> list[str]:
    """Data-quality warnings only; they hold a candidate back from High priority."""
    warnings = []
    if features["flag_fraction"] > 0:
        warnings.append("overlaps OVERFLOW/OUTLIER pixels")
    if features["min_edge"] < 2 * ARTIFACT_EDGE_PIXELS:
        warnings.append("near a frame edge or invalid pixel")
    return warnings


def priority(
    status: str,
    features: dict[str, float],
    chi2_dof: float,
    top_rank: float,
) -> str:
    if status not in ("eligible_for_review", "known_object_match"):
        return "low"
    if (
        features["n_det"] >= PRIORITY_HIGH_DETECTIONS
        and features["motion_significance"] >= PRIORITY_HIGH_SIGNIFICANCE
        and chi2_dof <= PRIORITY_HIGH_CHI2_DOF
        and not soft_warnings(features)
        and top_rank >= 1 - PRIORITY_HIGH_TOP_FRACTION
    ):
        return "high"
    return "medium"


def _pixel_position(frame: FrameData, ra: float, dec: float) -> tuple[float, float]:
    x, y = frame.wcs.all_world2pix(ra, dec, 0)
    return float(x) - frame.shift[1], float(y) - frame.shift[0]


def build_candidate(
    linked: Linked,
    index: int,
    features: dict[str, float],
    scores: dict[str, np.ndarray],
    ranks: dict[str, np.ndarray],
    explanation: list[str],
    context: Context,
    common: bool,
    counterparts: int = 0,
) -> dict[str, Any]:
    track = linked.tracks[index]
    match = known_object_match(linked, track, context)
    rules = evaluate_rules(
        linked, track, features, context, common, match, counterparts
    )
    status = decide(rules)
    top_rank = float(ranks[context.ranker][index])
    reference_hr = (context.reference_epoch - context.start).total_seconds() / 3600
    east, north, _ = predict(track.fit, reference_hr)
    ra, dec = context.plane.to_sky(np.array([east]), np.array([north]))
    members = sorted(
        (linked.detections[i] for i in track.members),
        key=lambda d: linked.times_hr[d.frame],
    )
    detections = []
    for d in members:
        frame = context.frames[d.frame]
        detections.append(
            {
                "observation_id": frame.id,
                "t": frame.observed_at.isoformat(),
                "ra": round(d.ra, 6),
                "dec": round(d.dec, 6),
                "x": round(d.x, 2),
                "y": round(d.y, 2),
                "sigma_arcsec": round(d.sigma_arcsec, 3),
                "centroid_model": "integrated_gaussian"
                if d.fit_chi2 is not None
                else "moments",
                "centroid_fit_chi2": round(d.fit_chi2, 3)
                if d.fit_chi2 is not None
                else None,
                "centroid_valid": d.centroid_valid,
                "snr": round(d.snr, 2),
                "wavelength_um": None
                if not np.isfinite(d.wavelength_um)
                else round(d.wavelength_um, 5),
                "flags": ["OVERFLOW/OUTLIER"] if d.flag_fraction > 0 else [],
            }
        )
    path = []
    nearby = []
    for frame_index, frame in enumerate(context.frames):
        px, py, _ = predict(track.fit, linked.times_hr[frame_index])
        pra, pdec = context.plane.to_sky(np.array([px]), np.array([py]))
        x, y = _pixel_position(frame, float(pra[0]), float(pdec[0]))
        height, width = frame.image.shape
        inside = -0.5 <= x < width - 0.5 and -0.5 <= y < height - 0.5
        path.append(
            {
                "observation_id": frame.id,
                "t": frame.observed_at.isoformat(),
                "ra": round(float(pra[0]), 6),
                "dec": round(float(pdec[0]), 6),
                "x": round(x, 2),
                "y": round(y, 2),
                "covered": bool(
                    inside
                    and np.isfinite(
                        frame.image[
                            min(max(round(y), 0), height - 1),
                            min(max(round(x), 0), width - 1),
                        ]
                    )
                ),
            }
        )
        for obj in frame.known_objects:
            oe, on = context.plane.to_offsets(
                np.array([obj["ra"]]), np.array([obj["dec"]])
            )
            if (
                np.hypot(oe[0] - px, on[0] - py) <= PREDICTION_NEIGHBOURHOOD_ARCSEC
                or obj["name"] == match["name"]
            ):
                nearby.append(
                    {
                        "observation_id": frame.id,
                        "name": obj["name"],
                        "ra": obj["ra"],
                        "dec": obj["dec"],
                        "x": obj["x"],
                        "y": obj["y"],
                        "vmag": obj["vmag"],
                        "covered": obj.get("covered", False),
                    }
                )
    scale = linked.pixel_scale_arcsec
    return {
        "candidate_key": candidate_key(
            context.region_id,
            context.grid_id,
            float(east),
            float(north),
            track.fit["vx"],
            track.fit["vy"],
            scale,
        ),
        "run_id": context.run_id,
        "region_id": context.region_id,
        "grid_id": context.grid_id,
        "status": status,
        "priority": priority(status, features, track.fit["chi2_dof"], top_rank),
        "ranker": context.ranker,
        "anomaly_score": float(scores[context.ranker][index]),
        "score_iforest": float(scores["iforest"][index]),
        "score_lof": float(scores["lof"][index]),
        "score_robust": float(scores["robust"][index]),
        "rank_percentile": top_rank,
        "motion_significance": float(track.fit["motion_significance"]),
        "chi2_dof": float(track.fit["chi2_dof"]),
        "detection_count": len(members),
        "reference_ra": float(ra[0]),
        "reference_dec": float(dec[0]),
        "reference_epoch": context.reference_epoch.isoformat(),
        "vx_arcsec_hr": float(track.fit["vx"]),
        "vy_arcsec_hr": float(track.fit["vy"]),
        "speed_arcsec_hr": float(track.fit["speed"]),
        "evidence": {
            "detections": detections,
            "fit": {
                "vx_arcsec_hr": round(track.fit["vx"], 3),
                "vy_arcsec_hr": round(track.fit["vy"], 3),
                "chi2_dof": round(track.fit["chi2_dof"], 3),
                "path": path,
            },
            "explanation": explanation,
            "validation": rules,
            "soft_warnings": soft_warnings(features)
            + (
                ["known-object check not completed"]
                if match["check"] == "not_completed"
                else []
            ),
            "known_match": {
                "check": match["check"],
                "name": match["name"] if match["check"] == "matched" else None,
                # A name seen in only some checked exposures is a lead, not a match.
                "possible_name": match["name"]
                if match["check"] == "not_completed"
                else None,
                "median_offset_arcsec": match["median_offset_arcsec"],
                "checked_exposures": match["checked"],
                "matched_exposures": match["matched"],
            },
            "predictions": nearby,
            "features": {k: round(float(v), 4) for k, v in features.items()},
        },
    }


def build_candidates(
    linked: Linked,
    rows: list[dict[str, float]],
    scores: dict[str, np.ndarray],
    ranks: dict[str, np.ndarray],
    explanations: list[list[str]],
    context: Context,
) -> list[dict[str, Any]]:
    if context.ranker not in RANKERS:
        raise ValueError(f"Unknown ranker {context.ranker}")
    moving = [i for i, t in enumerate(linked.tracks) if not t.stationary]
    shared = _common_indices(linked, moving)
    counterparts = stationary_counterparts(linked, moving)
    candidates = [
        build_candidate(
            linked,
            i,
            rows[i],
            scores,
            ranks,
            explanations[i],
            context,
            i in shared,
            counterparts.get(i, 0),
        )
        for i in moving
    ]
    order = {"high": 0, "medium": 1, "low": 2}
    return sorted(
        candidates,
        key=lambda c: (order[c["priority"]], -c["anomaly_score"], c["candidate_key"]),
    )


def _common_indices(linked: Linked, moving: list[int]) -> set[int]:
    return common_motion(linked, moving)
