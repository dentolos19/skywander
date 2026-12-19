"""Bounded, sky-aligned exposure evidence for human candidate investigation."""

import logging
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np
from candidate_validation import Context
from PIL import Image
from publish import upload_file
from region_budget import LeaseLost, WorkLimit
from scipy.ndimage import map_coordinates
from track_association import Linked

MAX_FRAMES = 12
MAX_SIZE = 640
MAX_CANDIDATES = 200  # Keep the same priority order and limit as the candidate API.
logger = logging.getLogger(__name__)


def render_cutouts(
    candidate: dict, linked: Linked, context: Context
) -> tuple[Image.Image, dict[str, Any]]:
    frames = context.frames
    by_id = {frame.id: i for i, frame in enumerate(frames)}
    detections = {
        by_id[d["observation_id"]]: d for d in candidate["evidence"]["detections"]
    }
    members = sorted(detections)
    # Include neighboring exposures so a missing detection can be inspected too.
    choices = list(range(max(0, members[0] - 1), min(len(frames), members[-1] + 2)))
    sampled = np.linspace(0, len(choices) - 1, min(MAX_FRAMES, len(choices)), dtype=int)
    missing = [i for i in choices if i not in detections]
    missing_sample = (
        [
            missing[i]
            for i in np.linspace(0, len(missing) - 1, min(2, len(missing)), dtype=int)
        ]
        if missing
        else []
    )
    selected = list(
        dict.fromkeys(
            [
                members[0],
                members[-1],
                *missing_sample,
                *(choices[i] for i in sampled),
                *members,
            ]
        )
    )[:MAX_FRAMES]
    selected.sort()
    east, north = context.plane.to_offsets(
        np.array([detections[i]["ra"] for i in members]),
        np.array([detections[i]["dec"] for i in members]),
    )
    offsets = linked.frame_offsets_arcsec[members]
    east, north = east - offsets[:, 0], north - offsets[:, 1]
    scale = linked.pixel_scale_arcsec
    size = max(32, int(np.ceil(max(np.ptp(east), np.ptp(north)) / scale)) + 16)
    if size > MAX_SIZE:
        raise ValueError("Candidate span exceeds the supported cutout size")
    center_e, center_n = (east.min() + east.max()) / 2, (north.min() + north.max()) / 2
    yy, xx = np.indices((size, size))
    grid_e = center_e + ((size - 1) / 2 - xx) * scale
    grid_n = center_n + ((size - 1) / 2 - yy) * scale
    images, records = [], []
    path = {p["observation_id"]: p for p in candidate["evidence"]["fit"]["path"]}
    for index in selected:
        frame = frames[index]
        ra, dec = context.plane.to_sky(
            grid_e + linked.frame_offsets_arcsec[index, 0],
            grid_n + linked.frame_offsets_arcsec[index, 1],
        )
        sx, sy = frame.wcs.all_world2pix(ra, dec, 0)
        coordinates = [sy - frame.shift[0], sx - frame.shift[1]]
        valid = np.isfinite(frame.image)
        norm = map_coordinates(
            valid.astype(float), coordinates, order=1, mode="constant", cval=0
        )
        mask = (
            map_coordinates(
                valid.astype(float), coordinates, order=0, mode="constant", cval=0
            )
            > 0.5
        )
        values = map_coordinates(
            np.where(valid, frame.image, 0),
            coordinates,
            order=1,
            mode="constant",
            cval=0,
        )
        values = np.divide(
            values, norm, out=np.full((size, size), np.nan), where=mask & (norm > 0)
        )
        images.append(values)
        point = detections.get(index, path[frame.id])
        pe, pn = context.plane.to_offsets(
            np.array([point["ra"]]), np.array([point["dec"]])
        )
        if index in detections:
            pe -= linked.frame_offsets_arcsec[index, 0]
            pn -= linked.frame_offsets_arcsec[index, 1]
        mx, my = (
            (size - 1) / 2 - (float(pe[0]) - center_e) / scale,
            (size - 1) / 2 - (float(pn[0]) - center_n) / scale,
        )
        covered = (
            0 <= round(mx) < size
            and 0 <= round(my) < size
            and np.isfinite(values[round(my), round(mx)])
        )
        waves = frame.wavelength_range_um
        records.append(
            {
                "observation_id": frame.id,
                "t": frame.observed_at.isoformat(),
                "coverage": float(np.isfinite(values).mean()),
                "target_covered": bool(covered),
                "detected": index in detections,
                "marker_x": round(mx, 3),
                "marker_y": round(my, 3),
                "wavelength_min_um": waves[0] if waves else None,
                "wavelength_max_um": waves[1] if waves else None,
            }
        )
    pixels = np.concatenate([image[np.isfinite(image)] for image in images])
    lower, upper = np.percentile(pixels, [1, 99]) if pixels.size else (0.0, 1.0)
    if upper <= lower:
        upper = lower + 1
    sprite = Image.new("RGBA", (size * len(images), size))
    for index, image in enumerate(images):
        valid = np.isfinite(image)
        gray = (
            np.clip(np.nan_to_num((image - lower) / (upper - lower), nan=0), 0, 1) * 255
        ).astype(np.uint8)
        rgba = np.stack([gray, gray, gray, valid.astype(np.uint8) * 255], axis=-1)
        sprite.paste(Image.fromarray(rgba), (size * index, 0))
    return sprite, {
        "available": True,
        "size": size,
        "scale_arcsec": scale,
        "frames_total": len(choices),
        "frames": records,
    }


def write_cutouts(
    candidates: list[dict],
    linked: Linked,
    context: Context,
    storage: Any,
    prefix: str,
    directory: Path,
    deadline: float,
    checkpoint: Callable[[], None] | None = None,
) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    for candidate in candidates:
        candidate["evidence"]["cutouts"] = {"available": False}
    seen = set()
    for candidate in candidates:
        if len(seen) >= MAX_CANDIDATES or time.monotonic() >= deadline - 10:
            break
        # Publication keeps the first track for each quantized key; its image must match.
        if candidate["candidate_key"] in seen:
            continue
        seen.add(candidate["candidate_key"])
        try:
            sprite, metadata = render_cutouts(candidate, linked, context)
            destination = directory / "candidate-cutouts.png"
            sprite.save(destination)
            key = (
                f"{prefix}/candidates/{context.run_id}/{candidate['candidate_key']}.png"
            )
            upload_file(storage, destination, key)
            candidate["evidence"]["cutouts"] = {**metadata, "key": key}
            if checkpoint:
                checkpoint()
        except LeaseLost:
            raise
        except WorkLimit:
            break
        except Exception as error:  # noqa: BLE001 - optional evidence must not discard candidate results
            logger.warning("Candidate cutouts unavailable: %s", type(error).__name__)
