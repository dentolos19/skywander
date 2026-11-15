"""Bounded, WCS-aligned individual exposures for the requested region."""

from pathlib import Path

import numpy as np
from PIL import Image
from publish import asset_prefix, upload_file

MAX_EXPOSURE_FRAMES = 12


def exposure_sources(rows):
    """Prioritize the ends and then the largest time gaps in a sorted inventory."""
    if len(rows) <= 1:
        return rows[:]
    offsets = [
        (row["observed_at"] - rows[0]["observed_at"]).total_seconds() for row in rows
    ]
    selected = [0, len(rows) - 1]
    remaining = set(range(1, len(rows) - 1))
    while remaining and len(selected) < MAX_EXPOSURE_FRAMES:
        index = max(
            remaining,
            key=lambda item: (
                min(abs(offsets[item] - offsets[chosen]) for chosen in selected),
                -item,
            ),
        )
        selected.append(index)
        remaining.remove(index)
    return [rows[index] for index in selected]


def write_exposures(frames, atlas, version, run_id, storage, directory: Path):
    if not frames:
        return {"available": False}
    # Keep the rendering bound even when called with a larger prepared sequence.
    indices = np.linspace(
        0, len(frames) - 1, min(MAX_EXPOSURE_FRAMES, len(frames)), dtype=int
    )
    selected = [frames[index] for index in indices]
    shape = selected[0].image.shape
    if len(shape) != 2 or any(frame.image.shape != shape for frame in selected):
        raise ValueError("Exposure grids have different sizes")
    height, width = shape
    if not 0 < width <= 640 or not 0 < height <= 640:
        raise ValueError("Exposure grid exceeds the supported size")
    finite = [frame.image[np.isfinite(frame.image)] for frame in selected]
    pixels = np.concatenate(finite)
    if not pixels.size:
        return {"available": False}
    lower, upper = np.percentile(pixels, [1, 99])
    if upper <= lower:
        upper = lower + 1
    sprite = Image.new("RGBA", (width * len(selected), height))
    records = []
    for index, frame in enumerate(selected):
        mask = np.isfinite(frame.image)
        values = np.clip(
            np.nan_to_num((frame.image - lower) / (upper - lower), nan=0), 0, 1
        )
        gray = (values * 255).astype(np.uint8)
        rgba = np.stack([gray, gray, gray, mask.astype(np.uint8) * 255], axis=-1)
        sprite.paste(Image.fromarray(np.flipud(rgba)), (index * width, 0))
        waves = frame.wavelength_range_um
        records.append(
            {
                "observation_id": frame.id,
                "t": frame.observed_at.isoformat(),
                "coverage": float(mask.mean()),
                "wavelength_min_um": waves[0] if waves else None,
                "wavelength_max_um": waves[1] if waves else None,
            }
        )
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / "region-exposures.png"
    sprite.save(path)
    key = f"{asset_prefix(atlas, version)}/exposures/{run_id}-{len(frames)}.png"
    upload_file(storage, path, key)
    return {
        "available": True,
        "width": width,
        "height": height,
        "frames_total": len(frames),
        "frames": records,
        "key": key,
    }
