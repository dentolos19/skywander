"""Consistent grayscale previews with transparent invalid pixels."""

import hashlib

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np


def brightness_scale(images):
    pixels = np.concatenate([image[np.isfinite(image)] for image in images])
    lower, upper = np.percentile(pixels, [1, 99])
    if not np.isfinite([lower, upper]).all() or upper <= lower:
        raise ValueError(
            "Cannot establish a brightness scale from flat or missing data"
        )
    return [float(lower), float(upper)]


def render_preview(image, scale, directory):
    valid = np.isfinite(image)
    pixels = np.clip(
        np.nan_to_num((image - scale[0]) / (scale[1] - scale[0]), nan=0), 0, 1
    )
    rgba = np.stack([pixels, pixels, pixels, valid.astype(float)], axis=-1)
    path = directory / "preview.png"
    plt.imsave(path, rgba, origin="lower")
    digest = hashlib.sha256(path.read_bytes()).hexdigest()[:24]
    output = directory / f"preview-{digest}.png"
    # replace() overwrites an identical earlier render on Windows as well as POSIX.
    path.replace(output)
    return output
