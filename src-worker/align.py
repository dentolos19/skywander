"""A stable celestial grid for a requested region."""

from astropy.wcs import WCS


class Rejected(ValueError):
    """An observation is unsuitable, rather than temporarily unavailable."""


def make_output_wcs(region):
    scale = region["pixel_scale_arcsec"] / 3600
    side = round(region["size_deg"] / scale)
    wcs = WCS(naxis=2)
    wcs.wcs.crpix = [(side + 1) / 2, (side + 1) / 2]
    wcs.wcs.crval = [region["ra"], region["dec"]]
    wcs.wcs.cdelt = [-scale, scale]
    wcs.wcs.ctype = ["RA---TAN", "DEC--TAN"]
    return wcs, (side, side)
