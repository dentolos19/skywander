"""Bounded, WCS-aligned individual exposures for the requested region."""

from pathlib import Path

import numpy as np
from PIL import Image
from publish import asset_prefix, upload_file


def write_exposures(frames, atlas, version, run_id, storage, directory: Path):
    if not frames:
        return {"available": False}
    # shortcut: sample at most 12 exposures; add paged sequences for longer observations.
    indices = np.linspace(0, len(frames) - 1, min(12, len(frames)), dtype=int)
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
