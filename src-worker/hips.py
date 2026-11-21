"""Sparse IVOA HiPS PNG pyramids in nested ICRS HEALPix coordinates."""

import base64
import json
import math
import shutil
from datetime import UTC, datetime
from functools import lru_cache

import numpy as np
from astropy import units as u
from astropy.io import fits
from astropy_healpix import HEALPix
from PIL import Image
from scipy.ndimage import map_coordinates
from skimage.measure import approximate_polygon, find_contours

TILE_ENCODING_VERSION = 2


@lru_cache(maxsize=4)
def nested_pixels(width=512):
    y, x = np.indices((width, width), dtype=np.int64)
    pixels = np.zeros_like(x)
    for bit in range(int(math.log2(width))):
        pixels |= ((x >> bit) & 1) << (2 * bit)
        pixels |= ((y >> bit) & 1) << (2 * bit + 1)
    # HiPS rotates the nested grid 90° for FITS, then flips FITS rows for PNG: a transpose.
    result = pixels.T.copy()
    result.setflags(write=False)
    return result


def tile_coordinates(order, pixel, width=512):
    hp = HEALPix(nside=2**order * width, order="nested")
    return hp.healpix_to_lonlat(pixel * width**2 + nested_pixels(width))


def coverage(mask, wcs):
    polygons = []
    for contour in find_contours(np.pad(mask.astype(float), 1), 0.5):
        contour = approximate_polygon(contour - 1, tolerance=2)
        if len(contour) < 4:
            continue
        ra, dec = wcs.all_pix2world(contour[:, 1], contour[:, 0], 0)
        polygons.append(np.column_stack((ra, dec)).tolist())
    # Fractions preserve small holes; viewport coverage is a sampled estimate.
    small = Image.fromarray(mask.astype(np.uint8) * 255).resize(
        (128, 128), Image.Resampling.BOX
    )
    return {
        "polygons": polygons,
        "mask": base64.b64encode(np.asarray(small).tobytes()).decode(),
        "mask_size": 128,
        "shape": list(mask.shape),
        "crpix": wcs.wcs.crpix.tolist(),
        "crval": wcs.wcs.crval.tolist(),
        "cdelt": wcs.wcs.cdelt.tolist(),
        "atlas_fraction": float(mask.mean()),
    }


def export_hips(
    a,
    mask,
    wcs,
    scale,
    directory,
    identity,
    *,
    coverage_data=None,
    coord_cache=None,
    previous_tiles=None,
    changed_mask=None,
):
    y, x = np.nonzero(mask)
    ra, dec = wcs.all_pix2world(x, y, 0)
    images = {"a": a}
    paths = {layer: [] for layer in images}
    tile_index = {}
    for layer in paths:
        (directory / layer).mkdir(parents=True, exist_ok=True)

    def tile_path(layer, order, pixel):
        return (
            directory
            / layer
            / f"Norder{order}/Dir{int(pixel) // 10000 * 10000}/Npix{pixel}.png"
        )

    height, width = mask.shape
    mask_f32 = mask.astype(np.float32)
    masked_images = {layer: np.where(mask, image, 0) for layer, image in images.items()}
    can_reuse = (
        previous_tiles is not None
        and changed_mask is not None
        and previous_tiles.get("scale") == list(scale)
    )
    prev_paths = previous_tiles["paths"] if can_reuse else {}
    current_order6 = {}

    for order in range(6, 2, -1):
        hp = HEALPix(nside=2**order, order="nested")
        pixels = (
            np.unique(hp.lonlat_to_healpix(ra * u.deg, dec * u.deg))
            if order == 6
            else np.unique(np.asarray(tile_index[str(order + 1)]) // 4)
        )
        tile_index[str(order)] = []
        overviews = (
            {layer: Image.new("RGBA", (27 * 64, 29 * 64)) for layer in paths}
            if order == 3
            else None
        )
        for pixel in pixels:
            pixel_int = int(pixel)
            reused = False
            if order == 6:
                cached = coord_cache.get(pixel_int) if coord_cache is not None else None
                if cached is None:
                    lon, lat = tile_coordinates(order, pixel_int)
                    sx, sy = wcs.all_world2pix(lon.deg, lat.deg, 0)
                    inside = (
                        np.isfinite(sx)
                        & np.isfinite(sy)
                        & (sx >= -1)
                        & (sx <= width)
                        & (sy >= -1)
                        & (sy <= height)
                    )
                    if inside.any():
                        bounds = (
                            max(0, int(np.floor(sy[inside].min())) - 1),
                            min(height, int(np.ceil(sy[inside].max())) + 2),
                            max(0, int(np.floor(sx[inside].min())) - 1),
                            min(width, int(np.ceil(sx[inside].max())) + 2),
                        )
                    else:
                        bounds = (0, 0, 0, 0)
                    cached = (sy, sx, bounds)
                    if coord_cache is not None:
                        coord_cache[pixel_int] = cached
                sy, sx, bounds = cached
                y0, y1, x0, x1 = bounds
                if (
                    can_reuse
                    and pixel_int in prev_paths
                    and (y0 >= y1 or x0 >= x1 or not changed_mask[y0:y1, x0:x1].any())
                ):
                    reused = True
                else:
                    coordinates = [sy, sx]
                    alpha = (
                        map_coordinates(
                            mask_f32,
                            coordinates,
                            order=0,
                            mode="constant",
                            cval=0,
                        )
                        > 0.5
                    )
                    norm = map_coordinates(
                        mask_f32,
                        coordinates,
                        order=1,
                        mode="constant",
                        cval=0,
                    )
                    alpha &= norm > 0
                    if not alpha.any():
                        continue
            tile_index[str(order)].append(pixel_int)
            for layer in images:
                path = tile_path(layer, order, pixel_int)
                path.parent.mkdir(parents=True, exist_ok=True)
                if order == 6 and reused:
                    shutil.copyfile(prev_paths[pixel_int], path)
                    paths[layer].append(path)
                    current_order6[pixel_int] = path
                    continue
                if order == 6:
                    values = map_coordinates(
                        masked_images[layer],
                        coordinates,
                        order=1,
                        mode="constant",
                        cval=0,
                    )
                    values = np.divide(
                        values, norm, out=np.zeros_like(values), where=alpha
                    )
                    gray = (
                        np.clip((values - scale[0]) / (scale[1] - scale[0]), 0, 1) * 255
                    ).astype(np.uint8)
                    png = Image.fromarray(
                        np.stack(
                            [gray, gray, gray, alpha.astype(np.uint8) * 255], axis=-1
                        )
                    )
                else:
                    combined = Image.new("RGBA", (1024, 1024))
                    for child, position in enumerate(
                        ((0, 0), (0, 512), (512, 0), (512, 512))
                    ):
                        child_path = tile_path(layer, order + 1, pixel_int * 4 + child)
                        if child_path.is_file():
                            with Image.open(child_path) as child_png:
                                combined.paste(child_png, position)
                    png = combined.resize((512, 512), Image.Resampling.BOX)
                png.save(path)
                paths[layer].append(path)
                if order == 6:
                    current_order6[pixel_int] = path
                if overviews:
                    overviews[layer].paste(
                        png.resize((64, 64), Image.Resampling.BOX),
                        (pixel_int % 27 * 64, pixel_int // 27 * 64),
                    )
        if overviews:
            for layer, overview in overviews.items():
                path = directory / layer / "Norder3/Allsky.png"
                path.parent.mkdir(exist_ok=True)
                overview.save(path)
                paths[layer].append(path)
    if previous_tiles is not None:
        previous_tiles["scale"] = list(scale)
        previous_tiles["paths"] = current_order6
    # MOC summarizes occupied order-6 tiles; alpha is the authoritative shared pixel mask.
    occupied = tile_index["6"]
    moc = fits.BinTableHDU.from_columns(
        [
            fits.Column(
                name="UNIQ",
                format="K",
                array=4 * 4**6 + np.asarray(occupied, dtype=np.int64),
            )
        ]
    )
    for key, value in {
        "PIXTYPE": "HEALPIX",
        "ORDERING": "NUNIQ",
        "COORDSYS": "C",
        "MOCORDER": 6,
        "MOCVERS": "1.1",
    }.items():
        moc.header[key] = value
    properties = {
        "obs_title": "Space Tekong SPHEREx Atlas",
        "dataproduct_type": "image",
        "hips_version": "1.4",
        "hips_release_date": datetime.now(UTC).isoformat(),
        "hips_status": "private master clonableOnce",
        "hips_frame": "equatorial",
        "hips_order": 6,
        "hips_order_min": 3,
        "hips_tile_width": 512,
        "hips_tile_format": "png",
        "hips_initial_ra": float(wcs.wcs.crval[0]),
        "hips_initial_dec": float(wcs.wcs.crval[1]),
        "hips_initial_fov": 3.6,
        "moc_sky_fraction": len(occupied) / (12 * 4**6),
        "obs_ack": "NASA/JPL-Caltech, SPHEREx, IRSA; visualization by Space Tekong",
    }
    cov = coverage_data if coverage_data is not None else coverage(mask, wcs)
    for layer, files in paths.items():
        root = directory / layer
        properties["creator_did"] = f"ivo://tekong/atlas/{identity}/{layer}"
        (root / "properties").write_text(
            "\n".join(f"{key} = {value}" for key, value in properties.items()) + "\n"
        )
        fits.HDUList([fits.PrimaryHDU(), moc]).writeto(
            root / "Moc.fits", overwrite=True
        )
        (root / "coverage.json").write_text(json.dumps({"tiles": tile_index, **cov}))
        files.extend([root / "properties", root / "Moc.fits", root / "coverage.json"])
    return paths, tile_index
