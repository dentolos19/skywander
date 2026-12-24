"""Compare detector versions on identical frozen real-image injections and stationary replays.

Run with PYTHONPATH pointing to an isolated baseline src/backend checkout for the old detector.
The cases manifest records the input archives and the injection truth; no discovery or jobs run.
"""

import argparse
import hashlib
import json
import platform
import sys
import time
from collections import Counter
from datetime import datetime
from importlib.metadata import version
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "src/backend"))

import numpy as np
from astropy.wcs import WCS
from config import DETECTION_VERSION
from detect_candidates import detect
from helpers.candidate_evaluation import recovered
from source_detection import FrameData


def read_frames(manifest, archive):
    sources = manifest["sources"]
    if not 3 <= len(sources) <= 150:
        raise ValueError("A benchmark needs 3–150 frozen independent frames")
    frames = []
    for i, source in enumerate(sources):
        path = Path(source["path"])
        if hashlib.sha256(path.read_bytes()).hexdigest() != source["sha256"]:
            raise ValueError(f"Source checksum differs: {path}")
        frame = FrameData(
            id=source["sha256"][:16],
            observed_at=datetime.fromisoformat(source["observed_at"]),
            image=archive[f"{i}_image"],
            wcs=WCS(source["wcs"]),
            wavelength=archive[f"{i}_wavelength"],
            bandwidth=archive[f"{i}_bandwidth"],
            retained_flags=archive[f"{i}_flagged"].astype(bool),
            known_checked=False,
        )
        weights = archive[f"{i}_weight"]
        frame.variance = np.divide(
            1, weights, out=np.full(weights.shape, np.nan), where=weights > 0
        )
        frame.detector = source.get("detector", 1)
        frames.append(frame)
    if (
        len({f.id for f in frames}) != len(frames)
        or len({f.observed_at for f in frames}) < 3
    ):
        raise ValueError(
            "Use independent source files at three distinct observation times"
        )
    start = datetime.fromisoformat(manifest["region"]["start"])
    end = datetime.fromisoformat(manifest["region"]["end"])
    if not all(start <= f.observed_at < end for f in frames):
        raise ValueError("All exposures must be inside the manifest's time interval")
    return frames


def measure(result, frames, case):
    candidates = result["candidates"]
    accepted = [
        c
        for c in candidates
        if c["status"] in ("eligible_for_review", "known_object_match")
    ]
    output = {
        "review_candidates": len(accepted),
        "statuses": dict(Counter(c["status"] for c in candidates)),
    }
    if case["kind"] != "injection":
        return output
    positions = case["positions"]
    indices = [i for i, p in enumerate(positions) if p is not None]
    errors = []
    by_frame = {}
    for i in indices:
        detections = [
            d
            for d in result["results"][i].detections
            if getattr(d, "centroid_valid", True)
        ]
        if detections:
            distance = min(
                np.hypot(d.x - positions[i][0], d.y - positions[i][1])
                for d in detections
            )
            if distance <= 1:
                errors.append(float(distance))
                by_frame[str(i)] = float(distance)
    return {
        **output,
        "recovered": recovered(result, case),
        "centroid_errors_pixels": errors,
        "centroid_errors_by_frame": by_frame,
        "rate": case["rate"],
        "snr": case["snr"],
    }


def prepare_cases(path, output, trials=2, seed=9421):
    from atlas import prepare_source
    from detection_frames import detection_arrays
    from helpers.candidate_evaluation import inject_fakes, make_fakes
    from scipy import ndimage
    from source_detection import detect_frame

    manifest = json.loads(path.read_text())
    region = {
        **manifest["region"],
        "start": datetime.fromisoformat(manifest["region"]["start"]),
        "end": datetime.fromisoformat(manifest["region"]["end"]),
    }
    if len(manifest["sources"]) > 150 or not 1 <= trials <= 10:
        raise ValueError("Use at most 150 exposures and 1–10 injection trials")
    arrays, sources = {}, []
    for row in manifest["sources"]:
        source_path = Path(row["path"])
        checksum = hashlib.sha256(source_path.read_bytes()).hexdigest()
        if checksum != row["sha256"]:
            raise ValueError(f"Source checksum differs: {source_path}")
        source = prepare_source(source_path, region)
        data = detection_arrays(source)
        if np.isfinite(data["image"]).mean() < 0.5:
            continue
        index = len(sources)
        detector = next(
            (c[1] for c in source["headers"]["IMAGE"] if c[0] == "DETECTOR"), None
        )
        sources.append(
            {
                "path": str(source_path.resolve()),
                "sha256": checksum,
                "detector": detector,
                "observed_at": source["observed_at"].isoformat(),
                "wcs": dict(source["target"].to_header()),
            }
        )
        arrays.update(
            {
                f"{index}_{key}": data[key]
                for key in ("image", "wavelength", "bandwidth", "flagged", "weight")
            }
        )
    if len(sources) < 3:
        raise ValueError(
            "At least three real exposures with usable region coverage are needed"
        )
    output.parent.mkdir(parents=True, exist_ok=True)
    frames_path, meta_path = (
        output.with_suffix(".frames.npz"),
        output.with_suffix(".frames.json"),
    )
    np.savez_compressed(frames_path, **arrays)
    metadata = {"region": manifest["region"], "sources": sources}
    meta_path.write_text(json.dumps(metadata, indent=2) + "\n")
    frames = read_frames(metadata, arrays)
    results = [detect_frame(frame) for frame in frames]
    avoid = np.array([[d.x, d.y] for result in results for d in result.detections])
    rng, images, cases = np.random.default_rng(seed), {}, []
    for trial in range(trials):
        fakes = make_fakes(
            frames,
            results,
            rng,
            float(manifest["region"]["pixel_scale_arcsec"]),
            avoid,
            snr_levels=(5.0, 10.0, 20.0),
            rate_levels=(0.05, 0.5, 2.0, 10.0),
        )
        for fake in fakes:
            key = f"injection-{len(cases)}"
            injected = inject_fakes(frames, results, [fake])
            for i, frame in enumerate(injected):
                images[f"{key}_{i}"] = frame.image
                images[f"{key}_{i}_variance"] = frames[i].variance
            cases.append({"id": key, "kind": "injection", "trial": trial, **fake})
    index = max(range(len(frames)), key=lambda i: np.isfinite(frames[i].image).sum())
    source, noise = frames[index], results[index].noise
    for trial in range(trials):
        key, shifts = f"null-{trial}", []
        for i in range(len(frames)):
            delta = rng.uniform(-0.25, 0.25, 2)
            shifts.append([-float(delta[0]), -float(delta[1])])
            mask = ndimage.shift(
                np.isfinite(source.image).astype(float),
                delta,
                order=1,
                mode="constant",
                cval=0,
            )
            image = ndimage.shift(
                np.nan_to_num(source.image), delta, order=1, mode="constant", cval=0
            )
            image = np.divide(
                image, mask, out=np.full(image.shape, np.nan), where=mask > 0.999
            )
            images[f"{key}_{i}"] = image + rng.normal(0, noise, image.shape)
            images[f"{key}_{i}_variance"] = noise**2
        cases.append(
            {
                "id": key,
                "kind": "stationary_replay",
                "source": index,
                "shifts": shifts,
                "trial": trial,
            }
        )
    archive_path = output.with_suffix(".npz")
    np.savez_compressed(archive_path, **images)
    output.write_text(
        json.dumps(
            {
                "seed": seed,
                "generator": DETECTION_VERSION,
                "frames": frames_path.name,
                "manifest": meta_path.name,
                "archive": archive_path.name,
                "cases": cases,
            },
            indent=2,
        )
        + "\n"
    )
    return {"frames": len(frames), "cases": len(cases), "seed": seed}


def benchmark(path):
    cases = json.loads(path.read_text())
    base = path.parent
    manifest = json.loads((base / cases["manifest"]).read_text())
    region = {
        **manifest["region"],
        "start": datetime.fromisoformat(manifest["region"]["start"]),
        "end": datetime.fromisoformat(manifest["region"]["end"]),
    }
    results = []
    started = time.monotonic()
    with (
        np.load(base / cases["frames"], allow_pickle=False) as images,
        np.load(base / cases["archive"], allow_pickle=False) as inputs,
    ):
        for case in cases["cases"]:
            frames = read_frames(manifest, images)
            if case["kind"] == "stationary_replay":
                source = frames[case["source"]]
                for i, frame in enumerate(frames):
                    frame.wcs = source.wcs
                    frame.wavelength = source.wavelength
                    frame.bandwidth = source.bandwidth
                    frame.detector = source.detector
                    frame.retained_flags = source.retained_flags
                    frame.variance = source.variance
                    frame.shift = tuple(case["shifts"][i])
            for i, frame in enumerate(frames):
                frame.image = inputs[f"{case['id']}_{i}"]
                variance_key = f"{case['id']}_{i}_variance"
                if variance_key in inputs:
                    frame.variance = inputs[variance_key]
            outcome = detect(frames, region, "accuracy-benchmark")
            results.append(
                {
                    "id": case["id"],
                    "kind": case["kind"],
                    **measure(outcome, frames, case),
                }
            )
    cells = {}
    for r in results:
        if r["kind"] == "injection":
            cell = cells.setdefault(
                f"snr={r['snr']:g}|rate={r['rate']:g}", {"recovered": 0, "total": 0}
            )
            cell["total"] += 1
            cell["recovered"] += r["recovered"]
    errors = [e for r in results for e in r.get("centroid_errors_pixels", [])]
    return {
        "algorithm": DETECTION_VERSION,
        "cases_sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        "archive_sha256": hashlib.sha256(
            (base / cases["archive"]).read_bytes()
        ).hexdigest(),
        "frames_sha256": hashlib.sha256(
            (base / cases["frames"]).read_bytes()
        ).hexdigest(),
        "manifest_sha256": hashlib.sha256(
            (base / cases["manifest"]).read_bytes()
        ).hexdigest(),
        "environment": {
            "numpy": version("numpy"),
            "python": platform.python_version(),
            "scipy": version("scipy"),
        },
        "seconds": time.monotonic() - started,
        "injections": cells,
        "centroid_median_pixels": float(np.median(errors)) if errors else None,
        "stationary_replay_review_candidates": sum(
            r["review_candidates"] for r in results if r["kind"] == "stationary_replay"
        ),
        "cases": results,
        "limitations": "Injected-source recovery and stationary replays are controlled experiments, not real-sky purity or catalog completeness. Gaussian noise and fixed injected flux omit some source/systematic noise. No JPL checks or supervised training occur.",
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--prepare",
        action="store_true",
        help="Freeze cases from a region and checksummed native-FITS manifest",
    )
    parser.add_argument("--seed", type=int, default=9421)
    parser.add_argument("--trials", type=int, default=2)
    parser.add_argument("cases", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.prepare:
        print(
            json.dumps(prepare_cases(args.cases, args.output, args.trials, args.seed))
        )
        raise SystemExit(0)
    result = benchmark(args.cases)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, allow_nan=False, indent=2) + "\n")
    print(
        json.dumps(
            {k: v for k, v in result.items() if k not in ("cases", "injections")}
        )
    )
