"""Evaluate detection against known objects and injected fake movers. None of this trains a model."""

from dataclasses import replace
from typing import Any

import numpy as np
from anomaly_detection import RANKERS
from candidate_validation import known_object_match
from config import LINK_MIN_DETECTIONS
from scipy import ndimage
from scipy.stats import spearmanr
from source_detection import FrameData, FrameResult
from track_association import Linked, frame_times_hr

SNR_LEVELS = (3.0, 5.0, 8.0, 12.0, 20.0, 30.0)
RATE_LEVELS_ARCSEC_HR = (0.5, 2.0, 10.0, 50.0, 200.0)
TRIALS_PER_BIN = 5
TOP_K = 10
INJECTION_MATCH_SIGMA = 2.0
MIN_OBSERVABLE_FRAMES = 3
EDGE_MARGIN = 12


def covered_objects(frames: list[FrameData]) -> dict[str, dict[str, Any]]:
    """Known objects the frames could have seen: at least three covered predictions."""
    seen: dict[str, dict[str, Any]] = {}
    for frame in frames:
        for obj in frame.known_objects:
            if not obj.get("covered"):
                continue
            entry = seen.setdefault(obj["name"], {"vmag": obj["vmag"], "frames": 0})
            entry["frames"] += 1
    return {name: v for name, v in seen.items() if v["frames"] >= LINK_MIN_DETECTIONS}


def _context_for(frames: list[FrameData], region: dict):
    from candidate_validation import Context
    from track_association import TangentPlane

    return Context(
        region_id=region["id"],
        grid_id="",
        ranker="iforest",
        run_id="",
        reference_epoch=frames[0].observed_at,
        start=frames[0].observed_at,
        plane=TangentPlane(region["ra"], region["dec"]),
        frames=frames,
    )


def known_recovery(
    linked: Linked, frames: list[FrameData], region: dict
) -> dict[str, Any]:
    objects = covered_objects(frames)
    context = _context_for(frames, region)
    matched: dict[str, dict[str, Any]] = {}
    for track in linked.tracks:
        if track.stationary:
            continue
        match = known_object_match(linked, track, context)
        if match["name"] and match["matched"] >= LINK_MIN_DETECTIONS:
            best = matched.get(match["name"])
            if best is None or match["matched"] > best["frames"]:
                matched[match["name"]] = {
                    "frames": match["matched"],
                    "median_offset_arcsec": match["median_offset_arcsec"],
                }
    rows: list[dict[str, Any]] = [
        {
            "name": name,
            "vmag": info["vmag"],
            "covered_frames": info["frames"],
            "recovered": name in matched,
            "linked_frames": matched.get(name, {}).get("frames", 0),
            "median_offset_arcsec": matched.get(name, {}).get("median_offset_arcsec"),
        }
        for name, info in objects.items()
    ]
    rows.sort(key=lambda r: r["vmag"])
    bins: dict[str, list[bool]] = {}
    for row in rows:
        bins.setdefault(f"V{int(row['vmag'])}-{int(row['vmag']) + 1}", []).append(
            row["recovered"]
        )
    return {
        "objects": rows,
        "recall_by_magnitude": {
            key: {"recovered": sum(v), "total": len(v)}
            for key, v in sorted(bins.items())
        },
        "brightest": rows[0] if rows else None,
    }


def ranker_comparison(
    linked: Linked, scores: dict[str, np.ndarray], frames: list[FrameData], region: dict
) -> dict[str, Any]:
    """Recall and artifacts in the top k, plus how much the rankers agree."""
    from anomaly_detection import track_features
    from candidate_validation import common_motion, decide, evaluate_rules

    context = _context_for(frames, region)
    features = track_features(linked)
    moving = [i for i, t in enumerate(linked.tracks) if not t.stationary]
    shared = common_motion(linked, moving)
    known, artifact = set(), set()
    for i in moving:
        match = known_object_match(linked, linked.tracks[i], context)
        rules = evaluate_rules(
            linked, linked.tracks[i], features[i], context, i in shared, match
        )
        status = decide(rules)
        if status == "known_object_match":
            known.add(i)
        elif status in ("artifact_suspect", "insufficient_evidence"):
            artifact.add(i)
    k = min(TOP_K, len(linked.tracks))
    tops = {name: set(np.argsort(-scores[name])[:k].tolist()) for name in RANKERS}
    output: dict[str, Any] = {
        "k": k,
        "known_tracks": len(known),
        "rankers": {
            name: {
                "known_in_top_k": len(top & known),
                "artifacts_in_top_k": len(top & artifact),
                "stationary_in_top_k": sum(linked.tracks[i].stationary for i in top),
            }
            for name, top in tops.items()
        },
        "jaccard": {},
        "spearman": {},
    }
    for a in RANKERS:
        for b in RANKERS:
            if a < b:
                union = tops[a] | tops[b]
                output["jaccard"][f"{a}~{b}"] = round(
                    len(tops[a] & tops[b]) / max(len(union), 1), 3
                )
                if len(scores[a]) > 2:
                    value = spearmanr(scores[a], scores[b]).statistic
                    output["spearman"][f"{a}~{b}"] = (
                        None if np.isnan(value) else round(float(value), 3)
                    )
    return output


def inject_fakes(
    frames: list[FrameData],
    results: list[FrameResult],
    fakes: list[dict[str, Any]],
) -> list[FrameData]:
    """Add scaled PSF stamps along each fake's path. Paths are in registered pixel coordinates."""
    images = [frame.image.copy() for frame in frames]
    for fake in fakes:
        for index, frame in enumerate(frames):
            position = fake["positions"][index]
            if position is None:
                continue
            x, y = position
            result = results[index]
            image = images[index]
            ix, iy = round(x), round(y)
            stamp = result.psf_stamp
            if stamp is None:
                sigma = result.fwhm_pixels / 2.355
                grid = np.arange(-4, 5)
                gx, gy = np.meshgrid(grid, grid)
                stamp = np.exp(-(gx**2 + gy**2) / (2 * sigma**2))
                stamp /= stamp.sum()
            radius = stamp.shape[0] // 2
            if not (
                radius + 2 <= ix < image.shape[1] - radius - 2
                and radius + 2 <= iy < image.shape[0] - radius - 2
            ):
                continue
            noise = float(result.noise[iy, ix])
            flux = fake["snr"] * noise / stamp.max()
            padded = np.pad(stamp * flux, 2)
            moved = ndimage.shift(padded, (y - iy, x - ix), order=3)
            window = image[
                iy - radius - 2 : iy + radius + 3, ix - radius - 2 : ix + radius + 3
            ]
            window += np.where(np.isfinite(window), moved, 0)
    return [
        replace(frame, image=image) for frame, image in zip(frames, images, strict=True)
    ]


def make_fakes(
    frames: list[FrameData],
    results: list[FrameResult],
    rng: np.random.Generator,
    scale: float,
    avoid: np.ndarray,
) -> list[dict[str, Any]]:
    """One fake per (SNR, rate) cell, placed away from real sources and visible in >=3 frames."""
    times = frame_times_hr(frames)
    height, width = frames[0].image.shape
    fakes = []
    for snr in SNR_LEVELS:
        for rate in RATE_LEVELS_ARCSEC_HR:
            for _ in range(60):
                centre = rng.uniform(
                    EDGE_MARGIN, [width - EDGE_MARGIN, height - EDGE_MARGIN]
                )
                angle = rng.uniform(0, 2 * np.pi)
                crossing = rng.uniform(times.min(), times.max())
                velocity = rate / scale * np.array([np.cos(angle), np.sin(angle)])
                positions: list[tuple[float, float] | None] = []
                for index, frame in enumerate(frames):
                    x, y = centre + velocity * (times[index] - crossing)
                    ux, uy = x - frame.shift[1], y - frame.shift[0]
                    ok = (
                        EDGE_MARGIN <= ux < width - EDGE_MARGIN
                        and EDGE_MARGIN <= uy < height - EDGE_MARGIN
                    )
                    ok = ok and bool(np.isfinite(frame.image[round(uy), round(ux)]))
                    positions.append((ux, uy) if ok else None)
                distinct = {
                    round(float(times[i]), 6) for i, p in enumerate(positions) if p
                }
                if len(distinct) < MIN_OBSERVABLE_FRAMES:
                    continue
                path = np.array([p for p in positions if p])
                if (
                    len(avoid)
                    and (
                        np.hypot(*(avoid[:, None, :] - path[None]).transpose(2, 0, 1))
                        < 4
                    ).any()
                ):
                    continue
                fakes.append({"snr": snr, "rate": rate, "positions": positions})
                break
    return fakes


def recovered(linked: Linked, fake: dict[str, Any]) -> bool:
    """A track matches the fake when at least three detections fall within 2 sigma of its true positions."""
    scale = linked.pixel_scale_arcsec
    for track in linked.tracks:
        if track.stationary:
            continue
        hits = set()
        for member in track.members:
            d = linked.detections[member]
            position = fake["positions"][d.frame]
            if position is None:
                continue
            distance = np.hypot(d.x - position[0], d.y - position[1])
            if distance <= INJECTION_MATCH_SIGMA * d.sigma_arcsec / scale:
                hits.add(d.frame)
        if len(hits) >= LINK_MIN_DETECTIONS:
            return True
    return False


def completeness(
    frames: list[FrameData],
    results: list[FrameResult],
    region: dict,
    seed: int = 7,
    trials: int = TRIALS_PER_BIN,
) -> dict[str, Any]:
    from detect_candidates import detect
    from track_association import associate

    rng = np.random.default_rng(seed)
    scale = abs(frames[0].wcs.wcs.cdelt[0]) * 3600
    base = [[d for d in r.detections] for r in results]
    avoid = np.array([[d.x, d.y] for per_frame in base for d in per_frame])
    counts: dict[str, list[int]] = {}
    for _ in range(trials):
        fakes = make_fakes(frames, results, rng, scale, avoid)
        injected = inject_fakes(frames, results, fakes)
        outcome = detect(injected, region, "injection", detections=None)
        linked: Linked = outcome["linked"]
        for fake in fakes:
            key = f"snr={fake['snr']:g}|rate={fake['rate']:g}"
            tally = counts.setdefault(key, [0, 0])
            tally[1] += 1
            tally[0] += int(recovered(linked, fake))
    del associate
    table = {
        k: {"recovered": v[0], "total": v[1], "completeness": v[0] / v[1]}
        for k, v in counts.items()
    }
    return {"cells": table, "fifty_percent_snr": fifty_percent(table)}


def fifty_percent(table: dict[str, dict[str, Any]]) -> dict[str, float | None]:
    """Lowest tested SNR at which a rate reaches 50% completeness."""
    result: dict[str, float | None] = {}
    for rate in RATE_LEVELS_ARCSEC_HR:
        reached = [
            snr
            for snr in SNR_LEVELS
            if (cell := table.get(f"snr={snr:g}|rate={rate:g}"))
            and cell["completeness"] >= 0.5
        ]
        result[f"{rate:g}"] = min(reached) if reached else None
    return result


def evaluate(
    frames: list[FrameData],
    region: dict,
    grid_id: str,
    ranker: str,
    inject: bool = False,
) -> dict[str, Any]:
    from detect_candidates import detect

    base = detect(frames, region, grid_id, ranker)
    linked: Linked = base["linked"]
    moving = [t for t in linked.tracks if not t.stationary]
    report: dict[str, Any] = {
        "summary": base["summary"],
        "known_objects": known_recovery(linked, frames, region),
        "rankers": ranker_comparison(linked, base["scores"], frames, region),
        "false_tracks": {
            "moving_tracks": len(moving),
            "top_candidates": [
                {
                    "key": c["candidate_key"],
                    "status": c["status"],
                    "priority": c["priority"],
                    "explanation": c["evidence"]["explanation"],
                }
                for c in base["candidates"][:TOP_K]
            ],
        },
    }
    detections = [r.detections for r in base["results"]]
    ablations: dict[str, Any] = {}
    variants: dict[str, dict[str, Any]] = {
        "fixed_radius": {"strategy": "fixed"},
        "no_stationary_removal": {"remove_stationary": False},
    }
    for name, options in variants.items():
        variant = detect(
            frames, region, grid_id, ranker, detections=detections, **options
        )
        variant_known = known_recovery(variant["linked"], frames, region)
        ablations[name] = {
            "moving_tracks": variant["summary"]["moving_tracks"],
            "known_recovered": sum(o["recovered"] for o in variant_known["objects"]),
            "known_total": len(variant_known["objects"]),
        }
    ablations["gated"] = {
        "moving_tracks": len(moving),
        "known_recovered": sum(
            o["recovered"] for o in report["known_objects"]["objects"]
        ),
        "known_total": len(report["known_objects"]["objects"]),
    }
    report["ablations"] = ablations
    if inject:
        report["injection"] = completeness(frames, base["results"], region)
    return report
