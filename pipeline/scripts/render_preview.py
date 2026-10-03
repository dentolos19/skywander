"""
render_preview.py
Space Tekong — SPHEREx cutout preview renderer

Downloads two SPHEREx FITS files (2025 and 2026), extracts a 0.3°×0.3°
cutout centred on RA=270.0, Dec=66.5607, normalises them with the SAME
stretch limits, and saves individual PNGs plus a side-by-side comparison.
"""

import os
import sys
import urllib.request
from pathlib import Path

import numpy as np
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from astropy.io import fits
from astropy.wcs import WCS

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

BASE_DIR = Path(__file__).resolve().parents[2]          # tekong/
DATA_DIR = BASE_DIR / "pipeline" / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)

FILES = {
    "2025": {
        "url": (
            "https://irsa.ipac.caltech.edu/ibe/data/spherex/qr2/level2/"
            "2025W33_2C/l2b-v20-2025-267/1/"
            "level2_2025W33_2C_0253_1D1_spx_l2b-v20-2025-267.fits"
        ),
        "path": DATA_DIR / "level2_2025W33_2C_0253_1D1_spx_l2b-v20-2025-267.fits",
        "out":  DATA_DIR / "preview_2025.png",
    },
    "2026": {
        "url": (
            "https://irsa.ipac.caltech.edu/ibe/data/spherex/qr2/level2/"
            "2026W16_1A/l2b-v24-2026-110/1/"
            "level2_2026W16_1A_0482_1D1_spx_l2b-v24-2026-110.fits"
        ),
        "path": DATA_DIR / "level2_2026W16_1A_0482_1D1_spx_l2b-v24-2026-110.fits",
        "out":  DATA_DIR / "preview_2026.png",
    },
}

COMPARISON_OUT = DATA_DIR / "preview_comparison.png"

TARGET_RA  = 270.0
TARGET_DEC = 66.5607
CUTOUT_DEG = 0.3          # degrees each side


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def download(url: str, dest: Path) -> None:
    """Download *url* to *dest*, showing a progress indicator."""
    print(f"  Downloading {dest.name} …", flush=True)
    req = urllib.request.Request(url, headers={"User-Agent": "SpaceTekong/1.0"})
    with urllib.request.urlopen(req) as resp, open(dest, "wb") as fh:
        total = int(resp.headers.get("Content-Length", 0))
        downloaded = 0
        chunk = 1 << 20  # 1 MB
        while True:
            block = resp.read(chunk)
            if not block:
                break
            fh.write(block)
            downloaded += len(block)
            if total:
                pct = downloaded / total * 100
                print(f"\r  {pct:5.1f}%  {downloaded>>20} / {total>>20} MB", end="", flush=True)
    print(f"\r  Done — {downloaded>>20} MB saved.               ")


def open_image_extension(fits_path: Path):
    """
    Return (data, wcs) for the IMAGE (or first non-empty image) extension.
    Tries hdu named 'IMAGE' first, then walks HDUs for 2-D float arrays.
    """
    with fits.open(fits_path, memmap=True) as hdul:
        # Try named extension
        for name in ("IMAGE", "SCI", "PRIMARY"):
            try:
                hdu = hdul[name]
                if hdu.data is not None and hdu.data.ndim >= 2:
                    data = hdu.data.copy().astype(np.float32)
                    wcs  = WCS(hdu.header, naxis=2)
                    print(f"  Used extension '{name}'  shape={data.shape}")
                    return data, wcs
            except KeyError:
                pass
        # Fall back: first HDU with 2-D data
        for hdu in hdul:
            if hdu.data is not None and hdu.data.ndim >= 2:
                data = hdu.data.copy().astype(np.float32)
                wcs  = WCS(hdu.header, naxis=2)
                print(f"  Used extension index {hdul.index(hdu)}  shape={data.shape}")
                return data, wcs
    raise ValueError(f"No image data found in {fits_path.name}")


def pixel_scale_arcsec(wcs: WCS) -> float:
    """Return the mean pixel scale in arcsec/pixel."""
    try:
        from astropy.wcs.utils import proj_plane_pixel_scales
        scales = proj_plane_pixel_scales(wcs)
        return float(np.mean(scales)) * 3600.0
    except Exception:
        # Manual fallback using CD matrix or CDELT
        try:
            cd = wcs.pixel_scale_matrix          # deg/pixel 2×2
            scale = np.sqrt(np.abs(np.linalg.det(cd))) * 3600.0
            return float(scale)
        except Exception:
            return float(np.abs(wcs.wcs.cdelt[0])) * 3600.0


def extract_cutout(data: np.ndarray, wcs: WCS, ra: float, dec: float,
                   size_deg: float):
    """
    Return a square cutout (ndarray) centred on *ra*, *dec*.
    Pads with NaN if the cutout extends beyond the image boundary.
    """
    cx, cy = wcs.all_world2pix(ra, dec, 0)   # 0-indexed pixel coords
    cx, cy = float(cx), float(cy)

    ps = pixel_scale_arcsec(wcs)             # arcsec/pixel
    half_pix = int(round((size_deg * 3600.0 / 2.0) / ps))

    nrows, ncols = data.shape[-2], data.shape[-1]
    # If data is 3-D (multi-band), take the first band
    img = data[0] if data.ndim == 3 else data

    # Pad to allow edge cutouts
    pad = half_pix + 1
    padded = np.full((nrows + 2 * pad, ncols + 2 * pad), np.nan, dtype=np.float32)
    padded[pad:pad + nrows, pad:pad + ncols] = img

    pcx = cx + pad
    pcy = cy + pad

    y0 = int(round(pcy)) - half_pix
    y1 = y0 + 2 * half_pix
    x0 = int(round(pcx)) - half_pix
    x1 = x0 + 2 * half_pix

    cutout = padded[y0:y1, x0:x1]

    cutout_deg = 2 * half_pix * ps / 3600.0
    print(f"  Pixel scale : {ps:.3f} arcsec/pixel")
    print(f"  Cutout size : {cutout.shape[1]} × {cutout.shape[0]} pixels  "
          f"({cutout_deg:.3f}° × {cutout_deg:.3f}°)")

    return cutout, ps


def stretch(data: np.ndarray, vmin: float, vmax: float) -> np.ndarray:
    """Linear stretch to [0, 1] using pre-computed vmin/vmax."""
    out = (data - vmin) / (vmax - vmin + 1e-30)
    return np.clip(out, 0, 1)


def save_single(img_norm: np.ndarray, title: str, out_path: Path,
                label: str) -> None:
    """Save a single normalised cutout as a grey-scale PNG."""
    fig, ax = plt.subplots(figsize=(6, 6), facecolor="black")
    ax.imshow(img_norm, origin="lower", cmap="gray", vmin=0, vmax=1,
              interpolation="nearest")
    ax.set_title(title, color="white", fontsize=13, pad=6)
    ax.set_xlabel(f"RA ≈ {TARGET_RA}°  Dec ≈ {TARGET_DEC}°", color="silver",
                  fontsize=8)
    ax.tick_params(colors="silver")
    for spine in ax.spines.values():
        spine.set_edgecolor("silver")
    ax.text(0.02, 0.97, label, transform=ax.transAxes, color="yellow",
            fontsize=9, va="top", ha="left",
            bbox=dict(facecolor="black", alpha=0.5, edgecolor="none"))
    plt.tight_layout()
    fig.savefig(out_path, dpi=150, bbox_inches="tight",
                facecolor=fig.get_facecolor())
    plt.close(fig)
    print(f"  Saved: {out_path}")


def save_comparison(imgs: dict, out_path: Path) -> None:
    """Save a side-by-side comparison PNG."""
    years = list(imgs.keys())
    fig, axes = plt.subplots(1, 2, figsize=(12, 6), facecolor="black",
                             gridspec_kw={"wspace": 0.04})
    for ax, yr in zip(axes, years):
        ax.imshow(imgs[yr], origin="lower", cmap="gray", vmin=0, vmax=1,
                  interpolation="nearest")
        ax.set_title(f"SPHEREx {yr}", color="white", fontsize=14, pad=5)
        ax.tick_params(colors="silver")
        for spine in ax.spines.values():
            spine.set_edgecolor("silver")

    fig.suptitle(
        f"Space Tekong — Sky Comparison\nRA={TARGET_RA}°  Dec={TARGET_DEC}°  "
        f"FOV={CUTOUT_DEG}°×{CUTOUT_DEG}°",
        color="white", fontsize=12, y=1.01,
    )
    fig.savefig(out_path, dpi=150, bbox_inches="tight",
                facecolor=fig.get_facecolor())
    plt.close(fig)
    print(f"  Saved: {out_path}")


# ---------------------------------------------------------------------------
# Importable entry point (used by run.py)
# ---------------------------------------------------------------------------

def render_previews(
    fits_paths: dict[str, "str | Path"],
    ra: float,
    dec: float,
    out_dir: "str | Path",
    cutout_deg: float = CUTOUT_DEG,
    aligned_arrays: "dict[str, np.ndarray] | None" = None,
) -> dict[str, Path]:
    """
    Render individual + comparison previews.

    Args:
        fits_paths: {"2025": path_to_fits, ...} — used when aligned_arrays is None
        ra, dec: target sky position (degrees)
        out_dir: directory to write PNGs into
        cutout_deg: side length of the square cutout in degrees
        aligned_arrays: pre-aligned arrays from align.align_frames(); if provided,
                        fits_paths is ignored and these arrays are rendered directly

    Returns:
        {"2025": Path(...), "2026": Path(...), "comparison": Path(...)}
    """
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    if aligned_arrays is not None:
        cutouts = aligned_arrays
    else:
        cutouts = {}
        for yr, path in fits_paths.items():
            print(f"\n[{yr}] Opening IMAGE extension …")
            data, wcs = open_image_extension(Path(path))
            print(f"[{yr}] Extracting {cutout_deg}°×{cutout_deg}° cutout …")
            cut, _ = extract_cutout(data, wcs, ra, dec, cutout_deg)
            cutouts[yr] = cut

    all_valid = np.concatenate([
        c[np.isfinite(c)].ravel() for c in cutouts.values()
    ])
    vmin = float(np.percentile(all_valid, 1))
    vmax = float(np.percentile(all_valid, 99))
    print(f"\nShared stretch  vmin={vmin:.4g}  vmax={vmax:.4g}")

    out_paths: dict[str, Path] = {}
    normed = {}
    for yr, cut in cutouts.items():
        nm = stretch(cut, vmin, vmax)
        normed[yr] = nm
        out_path = out_dir / f"preview_{yr}.png"
        title = f"SPHEREx {yr} — RA={ra}° Dec={dec}°"
        save_single(nm, title, out_path, f"FOV {cutout_deg}°×{cutout_deg}°")
        out_paths[yr] = out_path

    comparison_path = out_dir / "preview_comparison.png"
    save_comparison(normed, comparison_path)
    out_paths["comparison"] = comparison_path

    return out_paths


# ---------------------------------------------------------------------------
# Main (standalone CLI)
# ---------------------------------------------------------------------------

def main():
    print("=" * 60)
    print("Space Tekong — SPHEREx cutout preview renderer")
    print("=" * 60)

    for yr, meta in FILES.items():
        path: Path = meta["path"]
        if path.exists():
            print(f"\n[{yr}] File already exists: {path.name}  ({path.stat().st_size >> 20} MB)")
        else:
            print(f"\n[{yr}] Fetching from IRSA …")
            download(meta["url"], path)

    fits_paths = {yr: meta["path"] for yr, meta in FILES.items()}
    render_previews(fits_paths, TARGET_RA, TARGET_DEC, DATA_DIR)
    print("\nAll done.")


if __name__ == "__main__":
    main()
