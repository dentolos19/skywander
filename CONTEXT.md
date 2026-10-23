# Space Tekong

The feature is Atlas Viewer. Components, internal modules, types, helpers, and comments use Atlas terminology; frontend feature modules live in `src/lib/atlas/`. Legacy URLs, stored observation keys, standard astronomy names, and historical records retain compatibility identifiers.

A public atlas map for exploring known celestial objects and comparing SPHEREx observations across time. Free Exploration is the default. SPHEREx Analysis adds cumulative latest-valid snapshots and a date slider over the static DSS2 Color reference background.

See [the specifications](docs/specs.md) for product scope, [local development](docs/development.md) for viewer behavior, and [the pipeline guide](scripts/README.md) for processing and publication.

## Language

**Observation**:
A single SPHEREx exposure at an exact observation time, with an observation ID, detector, and processing revision. A reprocessed exposure is not a new observation time.

**Dataset**:
An accepted observation processed onto a compatible region/wavelength grid, identified by an immutable UUID. The retained observation catalog stores its source FITS, aligned FITS, preview, and evidence.

**Snapshot**:
An immutable cumulative atlas image. Each pixel uses the newest valid source through the cutoff, retains older coverage under later holes, and preserves its exact observation time. The timeline selects published daily cutoffs.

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
Published Postgres rows describing accepted datasets, weekly mosaics, ready comparisons, and bookmarks. Private Neon object keys identify assets. Atlas assets use bucket `atlas` exclusively, with version directories directly at its root; retained observations use `main`. Readers never fall back between buckets. Uploads finish before their catalog rows become available.

The tables are `atlas_observations` for individual observation assessments, `atlas_sources` for atlas input assessments, `atlas_snapshots` for cumulative daily maps, `atlas_mosaics` for completed weeks, `atlas_comparisons` for published pairs, and `atlas_bookmarks` for destinations. The October 17 rename migration preserves rows and relationships. API URLs retain their existing paths. Atlas object keys now begin with the version at the bucket root.

The user-requested October 17 production reset left application tables and both buckets empty, retaining schema and migration history. A later ingestion run repopulated the renamed atlas tables. The October 17 root-layout migration preserved 89 files and 92 source assessments, updating paths in 31 source rows; production had no mosaics or comparisons. Root-layout code remains pending deployment, and ingestion was canceled before the move. See [the rollout record](scripts/README.md#automation-and-rollout).

**Manifest**:
The database-derived JSON response for a selected individual-observation pair. The pipeline no longer uploads a manifest or public catalog pointer. The map uses its catalog and immutable snapshot APIs; weekly APIs remain available.

**Processing run**:
One execution of discovery, source assessment, calibration, rendering, and publication. A capped run can leave deferred inputs. Failure preserves previously published products.

**Catch-up**:
Successive capped CI runs that assess a deferred source backlog automatically. Each run repeats discovery and skips committed assessments. A completed batch does not imply a published map; check snapshot readiness separately.

`deploy.yml` has separate deployment and ingestion jobs. Every `main` push and manual release deploys first, then ingests. Manual `generate=true` runs only ingest; there is no scheduled trigger. Both jobs reuse Bun and uv dependency caches, and ingestion restores/saves the verified source cache before catch-up. Catch-up selects generation-only runs. The workflow-name concurrency group cancels active runs when newer runs start; its default queue can replace older pending runs. Local Justfile commands start required services; `CI=true` skips Compose.

**Cutout**:
A rectangular FITS extract cropped locally from anonymous public S3 sections. IRSA SIA supplies discovery metadata; the pipeline does not request pixels from IRSA's cutout service.

**Registration**:
Alignment checked against stationary structure. Weekly comparisons accept only patches that meet the recorded coverage and residual-shift limits.

**WCS**:
World Coordinate System information mapping pixels to celestial coordinates or measured wavelength. The pipeline preserves native spectral calibration and uses a common celestial grid.

**Suitable**:
An observation or comparison patch that passes the applicable calibration, wavelength, quality, coverage, and registration checks. The recorded thresholds support visualization and do not certify scientific equivalence.

**Moving-object region**:
A configured region with `moving_objects = true`. Each usable exposure becomes its own frame, which may cover only part of the region, so known asteroids and comets can be followed between exposure times. Default runs process these regions after the atlas. See [ADR 0022](docs/adr/0022-moving-object-regions.md).

**Known-object prediction**:
A JPL Small-Body Identification API position for a known asteroid or comet at a frame's mid-exposure time, computed from SPHEREx's recorded position. A prediction is reference information, not a detection, and it does not create a candidate.

**Track**:
All published frames of one moving-object region and wavelength group, in exposure order, shown at `/track` with each known object's predicted positions joined into a path. Its changes view subtracts the median of the frames to make moving sources stand out; it is a visualization, not a detection. See [ADR 0023](docs/adr/0023-moving-object-track-viewer.md).

**Known celestial object**:
Reference catalog information from bundled labels or CDS/SIMBAD lookups. Identification, constellation figures, and Wikipedia descriptions do not establish a detection in SPHEREx imagery.

**Candidate**:
A possible change requiring investigation, never a confirmed discovery. Automatic detection and ranking are outside the current scope; the retained manifest uses `candidates: []`.

**Snapshot**:
A cumulative map whose pixels use the newest valid exposure through a cutoff. The timeline selects days with published imagery; exact source dates and per-pixel times remain evidence. See [ADR 0012](docs/adr/0020-latest-valid-atlas-snapshots.md).
