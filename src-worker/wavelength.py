"""Native FITS spectral WCS supports QR3 calibration table shapes."""

import numpy as np
from astropy import units as u
from astropy.wcs import WCS


def spectral_wcs(header, hdul):
    header = header.copy()
    # SIP belongs to the celestial WCS, not the detector's wavelength calibration.
    for key in ("A_ORDER", "B_ORDER", "AP_ORDER", "BP_ORDER"):
        header.remove(key, ignore_missing=True)
    return WCS(header, fobj=hdul, key="W")


def wavelength_maps(hdul):
    header = hdul["IMAGE"].header
    spectral = spectral_wcs(header, hdul)
    y, x = np.indices(hdul["IMAGE"].data.shape)
    wavelength, bandwidth = spectral.pixel_to_world(x, y)
    return wavelength.to_value(u.um).astype(np.float32), bandwidth.to_value(
        u.um
    ).astype(np.float32)


def wavelength_at_position(hdul, ra, dec):
    header = hdul["IMAGE"].header
    x, y = WCS(header, naxis=2).all_world2pix(ra, dec, 0)
    spectral = spectral_wcs(header, hdul)
    wavelength, bandwidth = spectral.pixel_to_world(x, y)
    return float(wavelength.to_value(u.um)), float(bandwidth.to_value(u.um))
