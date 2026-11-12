"""Detect and rank moving-source candidates from a moving-object region's published frames."""

import argparse
import hashlib
import json
import os
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import uuid4

import numpy as np
import truststore

truststore.inject_into_ssl()

from align import make_output_wcs
from anomaly_detection import rank_tracks
from astropy.io import fits
from astropy.wcs import WCS
from candidate_validation import Context, build_candidates
from config import (
    DETECTION_VERSION,
    FLAG_OUTLIER_BIT,
    FLAG_OVERFLOW_BIT,
    LINK_MAX_RATE_ARCSEC_HR,
    RANKER_DEFAULT,
    load_config,
)
from database import (
    connect,
    group_lock,
    latest_candidate_hash,
    preferred_frames,
    record_failed_candidate_run,
    save_candidate_run,
)
from logger import get_logger
from publish import download_reference, storage_client
from reproject import reproject_interp
from source_detection import Detection, FrameData, detect_frame
from track_association import TangentPlane, associate, summary

logger = get_logger("candidates")


def reference_epoch(region: dict) -> datetime:
    """A fixed epoch, so candidate keys do not move as frames are added."""
    start = region["start"]
    if region.get("end_date"):
        end = datetime.combine(
            region["end_date"], datetime.min.time(), UTC
        ) + timedelta(days=1)
        return start + (end - start) / 2
    return start


def retained_flag_mask(
    source_path: Path, output_wcs: WCS, shape: tuple[int, int]
) -> np.ndarray:
    """OVERFLOW/OUTLIER pixels of the source cutout on the output grid (nearest neighbour).

    The aligned FITS keeps only a validity mask, so the cause of a flagged pixel lives in the source.
    """
    with fits.open(source_path, memmap=False) as hdul:
        flags = np.asarray(hdul["FLAGS"].data).astype(np.int64)
        wcs = WCS(hdul["IMAGE"].header, naxis=2)
    bits = (1 << FLAG_OVERFLOW_BIT) | (1 << FLAG_OUTLIER_BIT)
    mask, _ = reproject_interp(
        (((flags & bits) != 0).astype(np.float32), wcs),
        output_wcs,
        shape_out=shape,
        order="nearest-neighbor",
    )
    return np.nan_to_num(mask) > 0.5


def load_frames(
    connection: Any,
    storage: Any,
    region: dict,
    grid_id: str,
    directory: Path,
    rows: list[dict[str, Any]] | None = None,
) -> list[FrameData]:
    wcs, shape = make_output_wcs(region)
    directory.mkdir(parents=True, exist_ok=True)
    frames = []
    for row in rows if rows is not None else preferred_frames(connection, grid_id):
        aligned = directory / f"{row['id']}-aligned.fits"
        source = directory / f"{row['id']}-source.fits"
        if not aligned.exists():
            download_reference(storage, row["aligned_key"], aligned)
        if not source.exists():
            download_reference(storage, row["source_key"], source)
        with fits.open(aligned, memmap=False) as hdul:
            image = hdul["IMAGE"].data.astype(np.float32)
            wavelength = hdul["WAVELENGTH"].data.astype(np.float32)
            bandwidth = hdul["BANDWIDTH"].data.astype(np.float32)
        metadata = row["metadata"]
        shift = metadata["quality"]["registration_shift_pixels"]
        frames.append(
            FrameData(
                id=str(row["id"]),
                observed_at=row["observed_at"],
                image=image,
                wcs=wcs,
                shift=(float(shift[0]), float(shift[1])),
                wavelength=wavelength,
                bandwidth=bandwidth,
                retained_flags=retained_flag_mask(source, wcs, shape),
                known_objects=metadata.get("known_objects", {}).get("objects", []),
            )
        )
    return frames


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
        "candidates": candidates,
        "summary": {
            **summary(linked),
            "fwhm_pixels": [round(r.fwhm_pixels, 2) for r in results],
            "candidates": len(candidates),
        },
    }


def detect_grid(
    connection: Any,
    storage: Any,
    region: dict,
    wavelength: dict,
    directory: Path,
    ranker: str = RANKER_DEFAULT,
    force: bool = False,
) -> dict[str, int]:
    """Run detection for one grid and store it in one transaction. Returns count deltas."""
    grid_id = wavelength["grid_id"]
    with group_lock(connection, grid_id):
        rows = preferred_frames(connection, grid_id)
        if len(rows) < 3:
            logger.info(
                "%s: %s published frames; detection needs 3", grid_id, len(rows)
            )
            return {"candidates_skipped": 1}
        digest = frame_hash([str(row["id"]) for row in rows], ranker)
        if not force and latest_candidate_hash(connection, grid_id) == digest:
            logger.info("%s: candidates are current for %s frames", grid_id, len(rows))
            return {"candidates_skipped": 1}
        frames = load_frames(connection, storage, region, grid_id, directory, rows)
        run = {
            "id": str(uuid4()),
            "region_id": region["id"],
            "grid_id": grid_id,
            "algorithm_version": DETECTION_VERSION,
            "ranker": ranker,
            "frame_hash": digest,
            "frame_count": len(frames),
        }
        try:
            result = detect(frames, region, grid_id, ranker, run["id"])
            run["summary"] = result["summary"]
            stored = save_candidate_run(connection, run, result["candidates"])
        except Exception as error:  # noqa: BLE001
            logger.error("Candidate detection failed for %s: %s", grid_id, error)
            record_failed_candidate_run(connection, run, str(error))
            return {"candidates_failed": 1}
        logger.info(
            "%s: stored %s candidates from %s frames", grid_id, stored, len(frames)
        )
        return {"candidates_runs": 1, "candidates_stored": stored}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--config", type=Path, default=Path(__file__).with_name("config.toml")
    )
    parser.add_argument("--region", required=True, help="Moving-object region ID")
    parser.add_argument("--ranker", default=RANKER_DEFAULT)
    parser.add_argument(
        "--force", action="store_true", help="Run even if frames are unchanged"
    )
    parser.add_argument(
        "--dry-run", action="store_true", help="Detect and print without storing"
    )
    parser.add_argument(
        "--evaluate", action="store_true", help="Write the evaluation report"
    )
    parser.add_argument(
        "--inject", action="store_true", help="Add the injection completeness test"
    )
    args = parser.parse_args()
    config = load_config(args.config)
    region = next((r for r in config["regions"] if r["id"] == args.region), None)
    if region is None or not region.get("moving_objects"):
        parser.error("--region must name a moving-object region")
    scratch = Path.cwd() / ".tmp"
    scratch.mkdir(exist_ok=True)
    storage = storage_client()
    totals: dict[str, int] = {}
    with connect(os.environ["DATABASE_URL"]) as connection:
        for wavelength in region["wavelengths"]:
            directory = scratch / "candidates" / wavelength["grid_id"]
            if args.dry_run or args.evaluate:
                frames = load_frames(
                    connection, storage, region, wavelength["grid_id"], directory
                )
                result = detect(frames, region, wavelength["grid_id"], args.ranker)
                print(json.dumps(result["summary"], indent=2))
                for item in result["candidates"][:20]:
                    print(
                        item["priority"],
                        item["status"],
                        item["candidate_key"],
                        round(item["motion_significance"], 1),
                        item["evidence"]["known_match"]["name"],
                    )
                if args.evaluate:
                    from candidate_evaluation import evaluate

                    report = evaluate(
                        frames,
                        region,
                        wavelength["grid_id"],
                        args.ranker,
                        inject=args.inject,
                    )
                    path = scratch / "candidate-evaluation.json"
                    path.write_text(json.dumps(report, indent=2, default=str))
                    logger.info("Wrote %s", path)
            else:
                outcome = detect_grid(
                    connection,
                    storage,
                    region,
                    wavelength,
                    directory,
                    args.ranker,
                    args.force,
                )
                for key, value in outcome.items():
                    totals[key] = totals.get(key, 0) + value
    print(json.dumps(totals))
    return 1 if totals.get("candidates_failed") else 0


if __name__ == "__main__":
    sys.exit(main())
