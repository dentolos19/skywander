"""Detect and rank moving-source candidates from a requested region's per-exposure frames."""

import hashlib
import json
import logging
import time
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

import numpy as np
from align import Rejected
from anomaly_detection import rank_tracks
from atlas import revision_id
from candidate_validation import Context, build_candidates
from config import (
    DETECTION_MAX_FRAMES,
    DETECTION_TIME_LIMIT,
    DETECTION_TIME_RESERVE,
    DETECTION_VERSION,
    EVIDENCE_TIME_LIMIT,
    KNOWN_LOOKUP_MAX_FRAMES,
    KNOWN_LOOKUP_READ_TIMEOUT,
    KNOWN_LOOKUP_TIME_LIMIT,
    LINK_MAX_RATE_ARCSEC_HR,
    LINK_MIN_DETECTIONS,
    RANKER_DEFAULT,
)
from detection_frames import prepare_frame
from known_objects import (
    SB_IDENT_SOURCE,
    header_from_cards,
    mark_coverage,
    predict_known_objects,
)
from region_budget import LeaseLost, WorkLimit
from source_detection import Detection, FrameData, detect_frame
from track_association import TangentPlane, associate, summary

logger = logging.getLogger("candidates")


def reference_epoch(region: dict) -> datetime:
    """A fixed epoch, so candidate keys do not move as frames are added."""
    start = region["start"]
    if region.get("end"):
        return start + (region["end"] - start) / 2
    return start


def frame_hash(ids: list[str], ranker: str) -> str:
    text = json.dumps([DETECTION_VERSION, ranker, ids])
    return hashlib.sha256(text.encode()).hexdigest()[:32]


def detect(
    frames: list[FrameData],
    region: dict,
    grid_id: str,
    ranker: str = RANKER_DEFAULT,
    run_id: str | None = None,
    max_rate: float = LINK_MAX_RATE_ARCSEC_HR,
    remove_stationary: bool = True,
    strategy: str = "gated",
    detections: list[list[Detection]] | None = None,
) -> dict[str, Any]:
    """Stages A-D on in-memory frames, with no database or storage access."""
    results = [detect_frame(frame) for frame in frames] if detections is None else []
    per_frame = (
        detections if detections is not None else [r.detections for r in results]
    )
    linked = associate(
        frames,
        per_frame,
        (region["ra"], region["dec"]),
        max_rate=max_rate,
        remove_stationary=remove_stationary,
        strategy=strategy,
    )
    rows, scores, ranks, explanations = rank_tracks(linked, ranker)
    context = Context(
        region_id=region["id"],
        grid_id=grid_id,
        ranker=ranker,
        run_id=run_id or str(uuid4()),
        reference_epoch=reference_epoch(region),
        start=min(f.observed_at for f in frames),
        plane=TangentPlane(region["ra"], region["dec"]),
        frames=frames,
    )
    candidates = build_candidates(linked, rows, scores, ranks, explanations, context)
    return {
        "linked": linked,
        "results": results,
        "rows": rows,
        "scores": scores,
        "ranks": ranks,
        "explanations": explanations,
        "context": context,
        "candidates": candidates,
        "summary": {
            **summary(linked),
            "fwhm_pixels": [round(r.fwhm_pixels, 2) for r in results],
            "candidates": len(candidates),
            "centroids_total": sum(len(r.detections) for r in results),
            "centroids_rejected": sum(
                not d.centroid_valid for r in results for d in r.detections
            ),
        },
    }


def detection_sources(version: str, products: list[dict]) -> list[dict]:
    """Newest frozen revision of each exposure, ordered by time."""
    preferred: dict[str, dict] = {}
    for product in products:
        previous = preferred.get(product["source_id"])
        if previous is None or product["revision"] > previous["revision"]:
            preferred[product["source_id"]] = {
                **product,
                "id": revision_id(
                    version, product["source_id"], product["processing_version"]
                ),
            }
    return sorted(
        preferred.values(), key=lambda row: (row["observed_at"], row["source_id"])
    )


def lookup_plan(candidates: list[dict], limit: int) -> list[str]:
    """Exposures to check, covering whole tracks in review order until the lookup limit."""
    chosen: list[str] = []
    for item in candidates:
        if item["status"] != "eligible_for_review":
            continue
        needed = [
            d["observation_id"]
            for d in item["evidence"]["detections"]
            if d["observation_id"] not in chosen
        ]
        if len(chosen) + len(needed) <= limit:
            chosen.extend(needed)
    return chosen


def known_object_lookup(
    atlas: dict,
    frames: list[FrameData],
    candidates: list[dict],
    deadline: float,
    predict=predict_known_objects,
) -> dict[str, Any]:
    """Time-boxed JPL lookups. A frame stays unchecked unless its lookup answered."""
    plan = lookup_plan(candidates, KNOWN_LOOKUP_MAX_FRAMES)
    wanted = sum(c["status"] == "eligible_for_review" for c in candidates)
    report: dict[str, Any] = {
        "source": SB_IDENT_SOURCE,
        "requested": len(plan),
        "completed": 0,
        "error": None,
    }
    by_id = {frame.id: frame for frame in frames}
    stop = min(deadline, time.monotonic() + KNOWN_LOOKUP_TIME_LIMIT)
    for identity in plan:
        remaining = stop - time.monotonic()
        if remaining <= 5:
            report["error"] = "time limit"
            break
        try:
            found = predict(
                header_from_cards(by_id[identity].header_cards),
                atlas,
                min(KNOWN_LOOKUP_READ_TIMEOUT, remaining),
            )
        except Exception as error:  # noqa: BLE001 - a lookup failure must not fail detection
            logger.warning("Known-object lookup failed: %s", type(error).__name__)
            report["error"] = type(error).__name__
            break
        frame = by_id[identity]
        mark_coverage(found["objects"], np.isfinite(frame.image))
        frame.known_objects = found["objects"]
        frame.known_checked = True
        report["completed"] += 1
    if not wanted:
        report["status"] = "not_needed"
    elif not report["completed"]:
        report["status"] = "unavailable"
    elif (
        report["completed"] < len(plan)
        or report["error"]
        or any(
            not by_id[detection["observation_id"]].known_checked
            for candidate in candidates
            if candidate["status"] == "eligible_for_review"
            for detection in candidate["evidence"]["detections"]
        )
    ):
        report["status"] = "partial"
    else:
        report["status"] = "complete"
    return report


def detect_region(
    atlas: dict,
    version: str,
    products: list[dict],
    directory: Path,
    quota: Any = None,
    predict=predict_known_objects,
    storage: Any = None,
    checkpoint: Callable[[dict[str, Any]], None] | None = None,
    stop_at: float | None = None,
    search: bool = True,
    previews: bool = True,
) -> dict[str, Any]:
    """Detection for one request inventory; only a lost lease is raised.

    Returns the run record and its candidates. The caller stores both with the generation,
    so a skipped, incomplete or failed run is reported instead of an empty result.
    """
    run: dict[str, Any] = {
        "id": str(uuid4()),
        "request_id": atlas["request_id"],
        "algorithm_version": DETECTION_VERSION,
        "ranker": RANKER_DEFAULT,
        "frame_hash": "",
        "frame_count": 0,
        "status": "failed",
        "summary": {},
    }

    def finish(
        status: str,
        reason: str | None,
        message: str,
        candidates: list[dict] | None = None,
        extra: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        sequence = run["summary"].get("exposures")
        if sequence and sequence.get("available"):
            sequence["frames_examined"] = run["summary"]["exposure_frames_examined"]
        run["status"] = status
        run["summary"] = {
            **run["summary"],
            **(extra or {}),
            "reason": reason,
            "message": message,
        }
        logger.info("Candidate detection %s: %s", status, message)
        return {"run": run, "candidates": candidates or []}

    try:
        rows = detection_sources(version, products)
        available = len(rows)
        run["summary"] = {
            "frames_available": available,
            "frames_used": 0,
            "exposure_frames_examined": 0,
            "exposure_frames_usable": 0,
            **({"purpose": "previews"} if not search else {}),
        }
        used = rows[:DETECTION_MAX_FRAMES]
        run["frame_hash"] = frame_hash([str(row["id"]) for row in used], RANKER_DEFAULT)
        deadline = (
            stop_at if stop_at is not None else time.monotonic() + DETECTION_TIME_LIMIT
        )
        if quota is not None:
            deadline = min(deadline, quota.deadline - DETECTION_TIME_RESERVE)
        frames: list[FrameData] = []
        per_frame: list[list[Detection]] = []
        fwhm: list[float] = []
        rejected = 0
        cache = Path(".tmp/atlas-cache")

        last_saved_count = 0

        def save_exposures(preview):
            nonlocal last_saved_count
            if storage is None or not preview or time.monotonic() >= deadline:
                return
            from region_exposures import write_exposures

            try:
                sequence = write_exposures(
                    sorted(preview, key=lambda frame: (frame.observed_at, frame.id)),
                    atlas,
                    version,
                    run["id"],
                    storage,
                    directory,
                )
                if sequence["available"]:
                    sequence.update(
                        frames_available=available,
                        frames_examined=run["summary"]["exposure_frames_examined"],
                    )
                    last_saved_count = len(preview)
                run["summary"]["exposures"] = sequence
                if checkpoint:
                    checkpoint(
                        finish(
                            "skipped",
                            "interrupted",
                            "Exposure images are ready; candidate search did not finish.",
                        )
                    )
            except LeaseLost:
                raise
            except Exception as error:  # noqa: BLE001 - optional exposure images cannot discard candidates
                logger.warning(
                    "Region exposure images unavailable: %s", type(error).__name__
                )

        # Prepare playback independently of extraction, so a slow candidate search cannot
        # leave a sequence containing only the first few minutes of the inventory.
        prepared: dict[str, FrameData] = {}
        preview_rejected: set[str] = set()
        if storage is not None and previews:
            from region_exposures import exposure_sources

            preview: list[FrameData] = []
            for row in exposure_sources(rows):
                if quota is not None:
                    quota.check()
                if time.monotonic() >= deadline:
                    return finish(
                        "skipped",
                        "time_limit",
                        "Detection stopped at its time limit while preparing exposure images. No candidates were produced.",
                    )
                run["summary"]["exposure_frames_examined"] += 1
                try:
                    frame = prepare_frame(row, atlas, version, directory, cache)
                except Rejected:
                    preview_rejected.add(row["id"])
                    continue
                except (LeaseLost, WorkLimit):
                    raise
                except Exception as error:  # noqa: BLE001 - playback is optional
                    logger.warning(
                        "Exposure preparation failed: %s", type(error).__name__
                    )
                    continue
                prepared[row["id"]] = frame
                if not np.isfinite(frame.image).any():
                    continue
                preview.append(frame)
                run["summary"]["exposure_frames_usable"] = len(preview)
                if len(preview) in (2, 4, 8):
                    save_exposures(preview)
            sequence = run["summary"].get("exposures")
            if len(preview) != last_saved_count:
                save_exposures(preview)
            elif (
                checkpoint
                and isinstance(sequence, dict)
                and sequence.get("available")
                and sequence["frames_examined"]
                != run["summary"]["exposure_frames_examined"]
            ):
                # Update evidence without replacing the unchanged sprite.
                checkpoint(
                    finish(
                        "skipped",
                        "interrupted",
                        "Exposure images are ready; candidate search did not finish.",
                    )
                )
            # Retain only frames the original candidate search will use.
            candidate_ids = {row["id"] for row in used}
            prepared = {
                key: frame for key, frame in prepared.items() if key in candidate_ids
            }
            preview.clear()

        if not search:
            run["frame_count"] = run["summary"]["exposure_frames_usable"]
            return finish(
                "skipped",
                "on_demand",
                "Run a candidate search from Analysis → Candidates.",
            )

        def extract(frame):
            if available >= LINK_MIN_DETECTIONS:
                extracted = detect_frame(frame)
                per_frame.append(extracted.detections)
                fwhm.append(round(extracted.fwhm_pixels, 2))
            frame.wavelength = frame.bandwidth = None

        for index, row in enumerate(used):
            if quota is not None:
                quota.stage("processing", {"processed": index, "discovered": len(used)})
            if time.monotonic() >= deadline:
                return finish(
                    "skipped",
                    "time_limit",
                    f"Detection stopped at its time limit after reading {len(frames)} of {len(used)} exposures. No candidates were produced.",
                )
            if row["id"] in preview_rejected:
                rejected += 1
                continue
            try:
                frame = prepared.pop(row["id"], None)
                if frame is None:
                    frame = prepare_frame(row, atlas, version, directory, cache)
            except Rejected:
                rejected += 1
                continue
            if not np.isfinite(frame.image).any():
                rejected += 1
                continue
            frames.append(frame)
            if len(frames) == 2:
                extract(frames[0])
                extract(frames[1])
            elif len(frames) > 2:
                extract(frame)
        run["frame_count"] = len(frames)
        run["summary"].update(frames_used=len(frames), frames_rejected=rejected)
        if len(frames) < LINK_MIN_DETECTIONS:
            return finish(
                "skipped",
                "too_few_frames",
                f"Only {len(frames)} of {available} inventoried exposures had usable detection pixels; at least {LINK_MIN_DETECTIONS} are needed.",
            )
        ordered = sorted(
            zip(frames, per_frame, fwhm, strict=True),
            key=lambda row: (row[0].observed_at, row[0].id),
        )
        frames = [row[0] for row in ordered]
        per_frame = [row[1] for row in ordered]
        fwhm = [row[2] for row in ordered]
        result = detect(
            frames, atlas, version, RANKER_DEFAULT, run["id"], detections=per_frame
        )
        candidates = result["candidates"]
        lookup_deadline = time.monotonic() + KNOWN_LOOKUP_TIME_LIMIT
        if quota is not None:
            lookup_deadline = min(
                lookup_deadline, quota.deadline - EVIDENCE_TIME_LIMIT - 30
            )
        known = known_object_lookup(atlas, frames, candidates, lookup_deadline, predict)
        if known["completed"]:
            candidates = build_candidates(
                result["linked"],
                result["rows"],
                result["scores"],
                result["ranks"],
                result["explanations"],
                result["context"],
            )
        limited = available > len(used) or result["linked"].used_fallback
        outcome = finish(
            "incomplete" if limited else "complete",
            "frame_limit"
            if available > len(used)
            else "seed_limit"
            if limited
            else None,
            f"Searched {len(frames)} usable exposures from {available} inventoried exposures ({rejected} rejected)."
            + (
                f" Only the first {len(used)} of {available} exposures were examined."
                if available > len(used)
                else ""
            )
            + (
                " Linking reached its seed-pair limit; some possible tracks were not searched."
                if result["linked"].used_fallback
                else ""
            ),
            candidates,
            {
                **result["summary"],
                "fwhm_pixels": fwhm,
                "candidates": len(candidates),
                "frames_used": len(frames),
                "known_lookup": known,
            },
        )
        if checkpoint:
            checkpoint(outcome)
        if storage is not None:
            from candidate_cutouts import write_cutouts
            from publish import asset_prefix

            evidence_deadline = time.monotonic() + EVIDENCE_TIME_LIMIT
            if quota is not None:
                evidence_deadline = min(evidence_deadline, quota.deadline - 30)
            write_cutouts(
                candidates,
                result["linked"],
                result["context"],
                storage,
                asset_prefix(atlas, version),
                directory,
                evidence_deadline,
                (lambda: checkpoint(outcome)) if checkpoint else None,
            )
        return outcome
    except LeaseLost:
        raise
    except WorkLimit as error:
        return finish(
            "skipped",
            "time_limit" if error.reason == "time" else f"{error.reason}_limit",
            f"Detection stopped at a processing limit. No candidates were produced. {error}",
        )
    except Exception as error:
        logger.exception("Candidate detection failed")
        return finish(
            "failed",
            "error",
            f"Candidate detection failed ({type(error).__name__}). The imagery is unaffected.",
        )
