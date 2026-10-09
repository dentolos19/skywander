# Wavelength extracted via WCS-WAVE bilinear interpolation, not from IMAGE header

**Historical Decision**: The pipeline details below were superseded by [ADR 0007](0007-automated-sky-catalog.md) on October 8, 2026. See the [current pipeline documentation](../../pipeline/README.md).

SPHEREx wavelength varies continuously across the detector — the same sky position lands on a different pixel in each exposure, and wavelength is a function of pixel position. The IMAGE header carries no per-pixel wavelength key. The WCS-WAVE extension contains a 9×9 sparse control-point grid (pixel x, pixel y, wavelength, bandwidth) from which wavelength at any pixel can be obtained by bilinear interpolation.

We chose this over using the SIA `BAND` metadata (a coarse band label) because SIA bands span a wide wavelength range, while two frames in the same band can still differ by several nm at a specific sky position. Recording the interpolated value gives Aryan's evidence panel an honest, position-specific number.

## Consequences

- `pipeline/scripts/wavelength.py` owns this logic. `run.py` calls it after fetch and records the result per frame in the manifest.
- Frames are flagged incompatible if their wavelengths at the target position differ by more than 0.005 µm (roughly half a SPHEREx band). This check runs before alignment and rendering.
- The interpolation is accurate to a few nm. Higher precision requires the detailed spectral calibration products — acceptable for a visual comparison tool, not for photometry.
- Seed pair result: 0.9100 µm (2025) and 0.9103 µm (2026) — compatible.
