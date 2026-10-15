# Space Tekong

A public sky map for exploring known celestial objects and comparing SPHEREx observations across time. Free Exploration is the default. SPHEREx Analysis adds cumulative latest-valid snapshots with a date slider over the static DSS2 Color reference background.

See [the specifications](docs/specs.md) for product scope, [local development](docs/development.md) for viewer behavior, and [the pipeline guide](scripts/README.md) for processing and publication.

## Language

**Observation**:
A single SPHEREx exposure at an exact observation time, with an observation ID, detector, and processing revision. A reprocessed exposure is not a new observation time.

**Dataset**:
An accepted observation processed onto a compatible region/wavelength grid, identified by an immutable UUID. The retained observation catalog stores its source FITS, aligned FITS, preview, and evidence.

**Frame**:
One dataset represented in the retained observation viewer's manifest. Two frames at different observation times form an individual-observation comparison.

**Region or bookmark**:
A named sky position. In the map, choosing a region moves the camera without changing the snapshot cutoff or wavelength. The same configured regions define separate processing grids for the retained observation pipeline.

**Atlas**:
The fixed sky footprint and processing configuration used to build snapshots and retained weekly mosaics. The current northern atlas spans 3° around the North Ecliptic Pole. A navigable full-sky reference background does not imply full-sky SPHEREx coverage.

**Weekly mosaic**:
Calibrated, inverse-variance-weighted pixels from accepted observations in a completed UTC week, Monday through Monday. Week boundaries and exact source exposure times remain separate evidence.

**Comparison**:
Two successive available completed weekly mosaics at one compatible atlas version and wavelength, with gaps allowed. Only shared, registered coverage is displayed. Explicit `frameA`/`frameB` links instead compare two individual datasets.

**Catalog**:
Published Postgres rows describing accepted datasets, cumulative snapshots, retained weekly mosaics and comparisons, and bookmarks. Private R2 object keys identify assets. Uploads finish before their catalog rows become available.

**Manifest**:
The database-derived JSON response for a selected individual-observation pair. The pipeline no longer uploads a manifest or public catalog pointer. The map uses its catalog and immutable snapshot APIs; weekly APIs remain available.

**Processing run**:
One execution of discovery, source assessment, calibration, rendering, and publication. A capped run can leave deferred inputs. Failure preserves previously published products.

**Catch-up**:
Successive capped CI runs that assess a deferred source backlog automatically. Each run repeats discovery and skips committed assessments. A completed batch does not imply a published map; check snapshot readiness separately.

**Cutout**:
A rectangular FITS extract cropped locally from anonymous public S3 sections. IRSA SIA supplies discovery metadata; the pipeline does not request pixels from IRSA's cutout service.

**Registration**:
Alignment checked against stationary structure. Weekly comparisons accept only patches that meet the recorded coverage and residual-shift limits.

**WCS**:
World Coordinate System information mapping pixels to celestial coordinates or measured wavelength. The pipeline preserves native spectral calibration and uses a common celestial grid.

**Suitable**:
An observation or comparison patch that passes the applicable calibration, wavelength, quality, coverage, and registration checks. The recorded thresholds support visualization and do not certify scientific equivalence.

**Known celestial object**:
Reference catalog information from bundled labels or CDS/SIMBAD lookups. Identification, constellation figures, and Wikipedia descriptions do not establish a detection in SPHEREx imagery.

**Candidate**:
A possible change requiring investigation, never a confirmed discovery. Automatic detection and ranking are outside the current scope; the retained manifest uses `candidates: []`.

**Snapshot**:
A cumulative map whose pixels use the newest valid exposure through a cutoff. The timeline selects days with published imagery; exact source dates and per-pixel times remain evidence. See [ADR 0012](docs/adr/0012-latest-valid-sky-snapshots.md).
