# Space Tekong

A public tool for comparing SPHEREx sky observations and helping visitors notice what changed between dates.

## Language

**Observation**:
A single SPHEREx exposure of a sky region at a specific time. Identified by an OBSID and a processing-release version. A reprocessed exposure is not a new observation.
_Avoid_: image, picture, snapshot

**Frame**:
One observation as represented in the manifest — includes its OBSID, date, wavelength, coverage, preview URL, and source URL. Two frames form a comparison.
_Avoid_: image, photo

**Region**:
A named sky area identified by RA/Dec coordinates. The unit of comparison: visitors explore one region at a time.
_Avoid_: location, area, patch

**Comparison**:
The pairing of two frames from the same region at different dates and a compatible wavelength, displayed side-by-side or as a blink.
_Avoid_: diff, analysis

**Candidate**:
A sky position automatically flagged because pixel flux changed between two registered frames. Always labeled for investigation — never a confirmed discovery.
_Avoid_: detection, finding, discovery, object

**Manifest**:
The versioned JSON document the pipeline produces and the viewer consumes. Describes one or more comparisons with their evidence. The sole contract between the pipeline and the web app.
_Avoid_: config, data file, output

**Catalog**:
The currently published manifest, pointed to by a stable R2 reference. Updated atomically only after a processing run passes all validation.
_Avoid_: database, index

**Processing run**:
One execution of the complete pipeline: discover → pair → fetch → validate → render → publish. A failed run must not replace the current catalog.
_Avoid_: job, build, pipeline execution

**Cutout**:
A small rectangular sky extract taken from a full FITS file around a target position, requested via IRSA's cutout service. Smaller and cheaper than loading the full image.
_Avoid_: crop, clip, region extract

**Registration**:
Alignment of two frames so that stationary sources appear at the same pixel coordinates. A registration check confirms alignment is within tolerance.
_Avoid_: alignment (acceptable but less precise)

**WCS**:
World Coordinate System — the FITS header information that maps pixel coordinates to sky coordinates (RA/Dec). Used to check coverage, extract cutouts, and register frames.

**Suitable**:
A pair of frames that passes all quality checks (coverage, wavelength compatibility, flag percentage, NaN percentage) and can be published as a comparison. The opposite is unsuitable with a recorded rejection reason.
_Avoid_: valid (overloaded with HTTP/data meanings), good, clean
