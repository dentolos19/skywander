"""On-demand DR1 102-channel cube cutouts and common-grid false-color images."""

import io
import json
import math
import threading
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
from align import make_output_wcs
from astropy import units as u
from astropy.io import fits
from astropy.wcs import WCS
from astropy_healpix import HEALPix
from observation_index import BUCKET, public_s3
from PIL import Image

PRODUCT = "dr1-hips_20261026"
ROOT = "dr1/hips5_cube/hips_20261026/Norder5"
TILE_SIDE = 512
CHANNEL_COUNT = 102
BLANK_CHANNELS = frozenset((50, 51))
PIXEL_SCALE_ARCSEC = 12.9
MAX_SOURCE_BYTES = 350 * 1024 * 1024
MAX_TILES = 16
BLOCK_BYTES = 64 * 1024
READ_THREADS = 6


class _Budget:
    """Serialize lease and byte accounting while independent S3 reads run in parallel."""

    def __init__(self, quota):
        self.quota = quota
        self.lock = threading.Lock()
        self.stopped = threading.Event()

    def check(self):
        if self.stopped.is_set():
            raise RuntimeError("Cube reads were stopped")
        with self.lock:
            self.quota.check()

    def charge(self, amount):
        with self.lock:
            self.quota.charge("input_bytes", amount)


def _read_range(client, tile, offset, length, budget):
    if offset < 0 or length < 0 or offset + length > tile["bytes"]:
        raise ValueError("Cube byte range is outside its frozen source")
    if length == 0:
        return b""
    budget.check()
    end = offset + length - 1
    response = client.get_object(
        Bucket=BUCKET,
        Key=tile["key"],
        Range=f"bytes={offset}-{end}",
        IfMatch=tile["etag"],
    )
    body = response["Body"]
    chunks, total = [], 0
    try:
        if (
            response["ResponseMetadata"]["HTTPStatusCode"] != 206
            or response["ContentLength"] != length
            or response.get("ContentRange") != f"bytes {offset}-{end}/{tile['bytes']}"
        ):
            raise ValueError("NASA S3 did not honor the bounded cube range")
        while True:
            budget.check()
            chunk = body.read(min(1 << 20, length - total + 1))
            if not chunk:
                break
            budget.charge(len(chunk))
            total += len(chunk)
            if total > length:
                raise ValueError("NASA S3 returned an oversized cube range")
            chunks.append(chunk)
    finally:
        body.close()
    if total != length:
        raise ValueError("NASA S3 returned an incomplete cube range")
    return b"".join(chunks)


class _CubeReader(io.RawIOBase):
    """Small seekable range reader used to inspect FITS headers and channel tables."""

    def __init__(self, client, tile, budget):
        super().__init__()
        self.client, self.tile, self.budget = client, tile, budget
        self.position = 0
        self.blocks = OrderedDict()

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.position

    def seek(self, offset, whence=io.SEEK_SET):
        if whence == io.SEEK_CUR:
            offset += self.position
        elif whence == io.SEEK_END:
            offset += self.tile["bytes"]
        elif whence != io.SEEK_SET:
            raise ValueError("Invalid seek mode")
        if offset < 0:
            raise ValueError("Cannot seek before the cube")
        self.position = offset
        return offset

    def read(self, size=-1):
        if size < 0:
            size = self.tile["bytes"] - self.position
        size = min(size, max(0, self.tile["bytes"] - self.position))
        if size > 1024 * 1024:
            raise ValueError("Unexpected large FITS metadata read")
        pieces = []
        while size:
            start = self.position // BLOCK_BYTES * BLOCK_BYTES
            if start not in self.blocks:
                length = min(BLOCK_BYTES, self.tile["bytes"] - start)
                self.blocks[start] = _read_range(
                    self.client, self.tile, start, length, self.budget
                )
                if len(self.blocks) > 16:
                    self.blocks.popitem(last=False)
            block = self.blocks[start]
            offset = self.position - start
            piece = block[offset : offset + min(size, len(block) - offset)]
            pieces.append(piece)
            self.position += len(piece)
            size -= len(piece)
        return b"".join(pieces)


def _geometry(params):
    try:
        values = [params[name] for name in ("ra", "dec", "size_deg")]
        if any(isinstance(value, bool) for value in values):
            raise ValueError
        ra, dec, size = map(float, values)
        if not all(math.isfinite(value) for value in (ra, dec, size)):
            raise ValueError
        if not (0 <= ra <= 360 and -90 <= dec <= 90 and 0.05 <= size <= 1):
            raise ValueError
    except (KeyError, TypeError, ValueError) as error:
        raise ValueError(
            "Provide a valid sky center and width from 0.05 to 1 degree"
        ) from error
    return {
        "ra": ra % 360,
        "dec": dec,
        "size_deg": size,
        "pixel_scale_arcsec": PIXEL_SCALE_ARCSEC,
    }


def _tile_key(pixel):
    pixel = int(pixel)
    if not 0 <= pixel < 12 * 32**2:
        raise ValueError("Invalid HEALPix tile")
    return f"{ROOT}/Dir{pixel // 10000 * 10000}/Npix{pixel}_cube.fits"


def _inventory(client, geometry, pixels, previous, quota):
    keys = [_tile_key(pixel) for pixel in sorted(np.unique(pixels).tolist())]
    if not keys or len(keys) > MAX_TILES:
        raise ValueError("The requested sky region spans too many cube tiles")
    saved = None
    if previous is not None:
        if (
            not isinstance(previous, dict)
            or previous.get("product") != PRODUCT
            or previous.get("geometry") != geometry
            or not isinstance(previous.get("tiles"), list)
        ):
            raise ValueError("Invalid frozen cube inventory")
        saved = {tile["key"]: tile for tile in previous["tiles"]}
        if len(saved) != len(keys) or set(saved) != set(keys):
            raise ValueError("Frozen cube inventory does not match this sky region")
    tiles = []
    for key in keys:
        quota.check()
        head = client.head_object(Bucket=BUCKET, Key=key)
        etag, size = head.get("ETag"), head.get("ContentLength")
        if (
            not isinstance(etag, str)
            or not etag
            or not isinstance(size, int)
            or not 0 < size <= MAX_SOURCE_BYTES
        ):
            raise ValueError("NASA cube has an invalid size or ETag")
        tile = {"key": key, "etag": etag, "bytes": size}
        if saved is not None and saved[key] != tile:
            raise ValueError("NASA cube changed since the job inventory was frozen")
        tiles.append(tile)
    inventory = {"product": PRODUCT, "geometry": geometry, "tiles": tiles}
    if previous is not None and "checkpoints" in previous:
        inventory["checkpoints"] = previous["checkpoints"]
    quota.stage("reading", {"source_tiles": len(tiles)}, inventory=inventory)
    return tiles


def _date(value):
    if not isinstance(value, str):
        raise TypeError("Cube observation dates are missing")
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def _channels(table):
    required = {"DETECTOR", "SUBCHAN", "WAVELENGTH", "WL_MIN", "WL_MAX", "BANDWIDTH"}
    if len(table) != CHANNEL_COUNT or not required.issubset(table.names):
        raise ValueError("Invalid NASA cube spectral channel table")
    channels = []
    for index, row in enumerate(table):
        detector, subchannel = int(row["DETECTOR"]), int(row["SUBCHAN"])
        wavelength, low, high, bandwidth = (
            float(row[name]) for name in ("WAVELENGTH", "WL_MIN", "WL_MAX", "BANDWIDTH")
        )
        if (
            detector != index // 17 + 1
            or subchannel != index % 17 + 1
            or not all(
                math.isfinite(value) and value > 0
                for value in (wavelength, low, high, bandwidth)
            )
            or not low <= wavelength <= high
        ):
            raise ValueError("Invalid NASA cube channel metadata")
        channels.append(
            {
                "index": index,
                "number": index + 1,
                "detector": detector,
                "subchannel": subchannel,
                "wavelength_um": wavelength,
                "min_um": low,
                "max_um": high,
                "bandwidth_um": bandwidth,
            }
        )
    return channels


def _tile_metadata(client, tile, budget):
    with (
        _CubeReader(client, tile, budget) as source,
        fits.open(source, memmap=False, lazy_load_hdus=False) as hdul,
    ):
        primary = hdul[0].header
        if primary.get("TIMESYS") != "UTC" or primary.get("BLANKCH") != "D3:17,D4:01":
            raise ValueError("Unexpected NASA cube time or blank-channel metadata")
        starts, ends = _date(primary.get("DATE-BEG")), _date(primary.get("DATE-END"))
        if starts > ends:
            raise ValueError("Invalid NASA cube observation dates")
        offsets = {}
        for name, bitpix in (("IMAGE", -32), ("NHITS", 32), ("FLAGS", 32)):
            hdu = hdul[name]
            header = hdu.header
            if (
                header.get("NAXIS") != 3
                or tuple(header.get(f"NAXIS{i}") for i in (1, 2, 3))
                != (TILE_SIDE, TILE_SIDE, CHANNEL_COUNT)
                or header.get("BITPIX") != bitpix
                or header.get("BSCALE", 1) != 1
                or header.get("BZERO", 0) != 0
                or header.get("BLANK") is not None
            ):
                raise ValueError("Unsupported NASA cube array format")
            offsets[name] = hdu.fileinfo()["datLoc"]
        image_header = hdul["IMAGE"].header
        if image_header.get("BUNIT", "").strip() != "MJy/sr":
            raise ValueError("Unexpected NASA cube brightness units")
        wcs = WCS(image_header, fobj=hdul).celestial
        table = hdul["SPECTRAL_CHANNELS"].data.copy()
        channels = _channels(table)
        headers = {
            "primary": primary.tostring(sep="\n", endcard=False, padding=False),
            "image": image_header.tostring(sep="\n", endcard=False, padding=False),
        }
        return {
            "wcs": wcs,
            "offsets": offsets,
            "table": table,
            "channels": channels,
            "start": starts,
            "end": ends,
            "headers": headers,
        }


def _tile_plane(client, tile, offset, channel, bounds, dtype, budget):
    x0, x1, y0, y1 = bounds
    first = offset + (channel * TILE_SIDE * TILE_SIDE + y0 * TILE_SIDE) * 4
    data = _read_range(client, tile, first, (y1 - y0) * TILE_SIDE * 4, budget)
    return np.frombuffer(data, dtype=dtype).reshape(y1 - y0, TILE_SIDE)[:, x0:x1]


def _tile_coordinates(wcs, longitude, latitude):
    """Map HEALPix-assigned positions through HPX seams to nearest source pixels."""
    longitude, latitude = np.asarray(longitude), np.asarray(latitude)
    sx, sy = (np.asarray(value) for value in wcs.all_world2pix(longitude, latitude, 0))

    def inside(x, y):
        tolerance = 1e-5
        return (
            np.isfinite(x)
            & np.isfinite(y)
            & (x >= -0.5 - tolerance)
            & (x <= TILE_SIDE - 0.5 + tolerance)
            & (y >= -0.5 - tolerance)
            & (y <= TILE_SIDE - 0.5 + tolerance)
        )

    valid = inside(sx, sy)
    for shift in (1e-9, -1e-9):
        missing = ~valid
        if not missing.any():
            break
        # WCSLIB can choose the wrong HPX facet at exactly 0 or 180 degrees.
        # A microarcsecond-scale nudge selects the adjacent representation.
        tx, ty = wcs.all_world2pix(
            (longitude[missing] + shift) % 360, latitude[missing], 0
        )
        recovered = inside(tx, ty)
        targets = np.flatnonzero(missing)[recovered]
        sx[targets], sy[targets] = np.asarray(tx)[recovered], np.asarray(ty)[recovered]
        valid[targets] = True
    if not valid.all():
        raise ValueError("NASA cube WCS does not cover its assigned sky pixels")
    xi = np.clip(np.rint(sx), 0, TILE_SIDE - 1).astype(int)
    yi = np.clip(np.rint(sy), 0, TILE_SIDE - 1).astype(int)
    back_ra, back_dec = wcs.all_pix2world(xi, yi, 0)
    delta_ra = np.deg2rad(np.asarray(back_ra) - longitude)
    delta_dec = np.deg2rad(np.asarray(back_dec) - latitude)
    haversine = np.sin(delta_dec / 2) ** 2 + (
        np.cos(np.deg2rad(latitude))
        * np.cos(np.deg2rad(back_dec))
        * np.sin(delta_ra / 2) ** 2
    )
    separation = np.rad2deg(2 * np.arcsin(np.sqrt(np.clip(haversine, 0, 1)))) * 3600
    if not np.isfinite(separation).all() or np.any(separation > 2 * PIXEL_SCALE_ARCSEC):
        raise ValueError("NASA cube WCS round-trip exceeds the pixel tolerance")
    return xi, yi


def _read_channel(client, plans, channel, shape, budget):
    image = np.full(shape, np.nan, dtype=np.float32)
    hits = np.zeros(shape, dtype=np.int32)
    flags = np.zeros(shape, dtype=np.int32)
    for plan in plans:
        bounds, xi, yi = plan["bounds"], plan["xi"], plan["yi"]
        for name, dtype, output in (
            ("IMAGE", ">f4", image),
            ("NHITS", ">i4", hits),
            ("FLAGS", ">i4", flags),
        ):
            crop = _tile_plane(
                client,
                plan["tile"],
                plan["offsets"][name],
                channel,
                bounds,
                dtype,
                budget,
            )
            output.flat[plan["target"]] = crop[yi - bounds[2], xi - bounds[0]]
    return channel, (image, hits, flags)


def _render_gray(image, valid, path):
    pixels = image[valid]
    low, high = np.percentile(pixels, (2, 99.5))
    if high <= low:
        gray = np.full(image.shape, 128, dtype=np.uint8)
    else:
        scaled = np.clip((image - low) / (high - low), 0, 1) ** 0.5
        gray = np.nan_to_num(scaled * 255).astype(np.uint8)
    rgba = np.empty((*image.shape, 4), dtype=np.uint8)
    rgba[..., :3] = gray[..., None]
    rgba[..., 3] = np.where(valid, 255, 0)
    Image.fromarray(np.flipud(rgba), "RGBA").save(path)


def _wcs_metadata(wcs, shape):
    height, width = shape
    header = dict(wcs.to_header())
    header.update({"NAXIS": 2, "NAXIS1": width, "NAXIS2": height})
    x = [-0.5, width - 0.5, width - 0.5, -0.5]
    y = [height - 0.5, height - 0.5, -0.5, -0.5]
    ra, dec = wcs.all_pix2world(x, y, 0)
    return header, [[float(a), float(b)] for a, b in zip(ra, dec, strict=True)]


def _cube_fits(path, arrays, wcs, table, sources, dates):
    primary = fits.PrimaryHDU()
    primary.header["ORIGIN"] = "Space Tekong"
    primary.header["PRODUCT"] = PRODUCT
    primary.header["DATE-BEG"], primary.header["DATE-END"] = dates
    primary.header["TIMESYS"] = "UTC"
    primary.header["BLANKCH"] = "D3:17,D4:01"
    header = wcs.to_header()
    hdus = [primary]
    for name, data in arrays.items():
        hdu = fits.CompImageHDU(
            data, header=header, name=name, compression_type="GZIP_2", quantize_level=0
        )
        if name == "IMAGE":
            hdu.header["BUNIT"] = "MJy/sr"
        hdus.append(hdu)
    hdus.append(fits.BinTableHDU(data=table, name="SPECTRAL_CHANNELS"))
    provenance = json.dumps(sources, separators=(",", ":"), ensure_ascii=True)
    hdus.append(
        fits.BinTableHDU.from_columns(
            [
                fits.Column(
                    name="JSON", format=f"{len(provenance)}A", array=[provenance]
                )
            ],
            name="SOURCE_HEADERS",
        )
    )
    fits.HDUList(hdus).writeto(path, overwrite=True, checksum=True)


def run_cube(params, quota, directory):
    """Freeze NASA cube tiles, then cache all 102 common-grid channel planes on demand."""
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    geometry = _geometry(params)
    output_wcs, shape = make_output_wcs(geometry)
    y, x = np.indices(shape)
    longitude, latitude = output_wcs.all_pix2world(x, y, 0)
    hp = HEALPix(nside=32, order="nested", frame="icrs")
    pixels = hp.lonlat_to_healpix(longitude * u.deg, latitude * u.deg)
    client = public_s3()
    tiles = _inventory(client, geometry, pixels, params.get("_inventory"), quota)
    budget = _Budget(quota)
    values = np.full((CHANNEL_COUNT, *shape), np.nan, dtype=np.float32)
    hits = np.zeros((CHANNEL_COUNT, *shape), dtype=np.int32)
    flags = np.zeros((CHANNEL_COUNT, *shape), dtype=np.int32)
    first, source_headers, starts, ends, plans = None, [], [], [], []
    for tile in tiles:
        metadata = _tile_metadata(client, tile, budget)
        if first is None:
            first = metadata
        elif metadata["channels"] != first["channels"]:
            raise ValueError("NASA cube tiles disagree on spectral channels")
        starts.append(metadata["start"])
        ends.append(metadata["end"])
        source_headers.append({**tile, **metadata["headers"]})
        pixel = int(tile["key"].split("/Npix", 1)[1].split("_", 1)[0])
        selected = pixels == pixel
        xi, yi = _tile_coordinates(
            metadata["wcs"], longitude[selected], latitude[selected]
        )
        target = np.flatnonzero(selected)
        bounds = (int(xi.min()), int(xi.max()) + 1, int(yi.min()), int(yi.max()) + 1)
        plans.append(
            {
                "tile": tile,
                "offsets": metadata["offsets"],
                "bounds": bounds,
                "xi": xi,
                "yi": yi,
                "target": target,
            }
        )
    completed = 0
    quota.stage(
        "reading",
        {
            "channels_processed": completed,
            "channels_total": CHANNEL_COUNT - len(BLANK_CHANNELS),
        },
    )
    with ThreadPoolExecutor(max_workers=READ_THREADS) as pool:
        futures = [
            pool.submit(_read_channel, client, plans, channel, shape, budget)
            for channel in range(CHANNEL_COUNT)
            if channel not in BLANK_CHANNELS
        ]
        try:
            for future in as_completed(futures):
                channel, (image, count, quality) = future.result()
                values[channel], hits[channel], flags[channel] = image, count, quality
                completed += 1
                with budget.lock:
                    quota.stage(
                        "reading",
                        {
                            "channels_processed": completed,
                            "channels_total": CHANNEL_COUNT - len(BLANK_CHANNELS),
                        },
                    )
        except Exception:
            budget.stopped.set()
            for future in futures:
                future.cancel()
            raise
    assert first is not None
    valid = np.isfinite(values) & (hits > 0)
    values[~valid] = np.nan
    channels, assets = [], {"cube.fits": "cube.fits"}
    for index, channel in enumerate(first["channels"]):
        quota.check()
        coverage = float(valid[index].mean())
        available = index not in BLANK_CHANNELS and coverage > 0
        preview = f"channel-{index:03}.png" if available else None
        if preview:
            _render_gray(values[index], valid[index], directory / preview)
            assets[preview] = preview
        channels.append(
            {
                **channel,
                "available": available,
                "coverage": coverage,
                "preview": preview,
                "unavailable_reason": None
                if available
                else "blank"
                if index in BLANK_CHANNELS
                else "no_data",
            }
        )
    if not any(channel["available"] for channel in channels):
        return {
            "kind": "cube",
            "available": False,
            "reason": "No usable data was found for these settings.",
            "assets": {},
        }
    dates = (
        min(starts).isoformat().replace("+00:00", "Z"),
        max(ends).isoformat().replace("+00:00", "Z"),
    )
    quota.check()
    _cube_fits(
        directory / "cube.fits",
        {"IMAGE": values, "NHITS": hits, "FLAGS": flags},
        output_wcs,
        first["table"],
        source_headers,
        dates,
    )
    wcs, corners = _wcs_metadata(output_wcs, shape)
    return {
        "kind": "cube",
        "width": shape[1],
        "height": shape[0],
        "region": geometry,
        "wcs": wcs,
        "corners": corners,
        "release": "dr1",
        "units": "MJy/sr",
        "date_start": dates[0],
        "date_end": dates[1],
        "source_tiles": tiles,
        "channels": channels,
        "assets": assets,
    }


def run_rgb(params, parent_manifest, quota, directory):
    """Build a false-color preview and physical three-plane FITS from a published cube."""
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    try:
        choices = params
        indexes = [choices[name] for name in ("red", "green", "blue")]
        if any(
            isinstance(index, bool)
            or not isinstance(index, int)
            or not 0 <= index < CHANNEL_COUNT
            for index in indexes
        ):
            raise ValueError
        if any(
            not parent_manifest["channels"][index]["available"] for index in indexes
        ):
            raise ValueError
    except (KeyError, IndexError, TypeError, ValueError) as error:
        raise ValueError("Choose three available cube channels") from error
    quota.check()
    with fits.open(directory / "cube.fits", memmap=False) as cube:
        arrays = {
            name: np.stack([np.asarray(cube[name].section[index]) for index in indexes])
            for name in ("IMAGE", "NHITS", "FLAGS")
        }
        table = cube["SPECTRAL_CHANNELS"].data[indexes].copy()
        source_headers = cube["SOURCE_HEADERS"].data.copy()
        primary = cube[0].header.copy()
        image_header = cube["IMAGE"].header.copy()
    valid = np.isfinite(arrays["IMAGE"]) & (arrays["NHITS"] > 0)
    common = np.all(valid, axis=0)
    if not common.any():
        raise ValueError("The selected channels have no common usable coverage")
    samples = arrays["IMAGE"][:, common].ravel()
    low, high = (float(value) for value in np.percentile(samples, (2, 99.5)))
    rgba = np.empty((*common.shape, 4), dtype=np.uint8)
    for i in range(3):
        if high <= low:
            rgba[..., i] = 128
        else:
            scaled = np.clip((arrays["IMAGE"][i] - low) / (high - low), 0, 1) ** 0.5
            rgba[..., i] = np.nan_to_num(scaled * 255).astype(np.uint8)
    rgba[..., 3] = np.where(common, 255, 0)
    quota.check()
    Image.fromarray(np.flipud(rgba), "RGBA").save(directory / "rgb.png")
    primary["REDIDX"], primary["GREENIDX"], primary["BLUEIDX"] = indexes
    hdus = [fits.PrimaryHDU(header=primary)]
    for name, data in arrays.items():
        hdu = fits.CompImageHDU(
            data,
            header=image_header,
            name=name,
            compression_type="GZIP_2",
            quantize_level=0,
        )
        if name == "IMAGE":
            hdu.header["BUNIT"] = "MJy/sr"
        elif "BUNIT" in hdu.header:
            del hdu.header["BUNIT"]
        hdus.append(hdu)
    valid_hdu = fits.CompImageHDU(
        common.astype(np.uint8),
        header=image_header,
        name="VALID",
        compression_type="GZIP_2",
    )
    if "BUNIT" in valid_hdu.header:
        del valid_hdu.header["BUNIT"]
    hdus.append(valid_hdu)
    hdus.append(fits.BinTableHDU(data=table, name="SPECTRAL_CHANNELS"))
    hdus.append(fits.BinTableHDU(data=source_headers, name="SOURCE_HEADERS"))
    fits.HDUList(hdus).writeto(directory / "rgb.fits", overwrite=True, checksum=True)
    return {
        "kind": "rgb",
        **{
            key: parent_manifest[key]
            for key in (
                "width",
                "height",
                "region",
                "wcs",
                "corners",
                "release",
                "units",
                "date_start",
                "date_end",
                "source_tiles",
            )
        },
        "channels": dict(zip(("red", "green", "blue"), indexes, strict=True)),
        "coverage": float(common.mean()),
        "stretch": {
            "method": "shared_sqrt_percentile_2_99_5",
            "low": low,
            "high": high,
        },
        "assets": {"rgb.png": "rgb.png", "rgb.fits": "rgb.fits"},
    }
