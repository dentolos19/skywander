# One Sky Map With Weekly Comparisons

Space Tekong uses Aladin Lite 3.8.2 for a persistent ICRS sky camera. DSS2 Color provides the static **Reference Background**. The three northern regions are bookmarks; selecting a bookmark moves the camera and preserves the comparison and wavelength. SPHEREx coverage is initially restricted to a fixed 3° TAN footprint around RA 270°, Dec 66.5607°, sampled at 6.2 arcseconds per pixel.

## Products And Publication

`scripts/config.toml` defines the atlas alongside the retained individual-observation regions. The default pipeline assesses atlas sources; `--observations` runs the previous observation pipeline. Discovery covers the configured history on every run, splits SIA overflow responses, and deduplicates upstream source revisions across wavelength groups. Each run processes at most 100 new distinct revisions. Deferred inputs prevent their week from being published.

Anonymous public S3 reads preserve native FITS calibration and quality information. Atlas selection examines measured wavelengths at individual pixels, including useful pixels away from the detector center. The verified source cache remains bounded to 2 GiB. Downloads and intermediate files remain under `.tmp/`.

Weeks begin Monday at 00:00 UTC and end at the next Monday. The current week and a partial configured boundary week are excluded. A completed week becomes eligible after every discovered source revision has been assessed. Accepted fragments contribute calibrated MJy/sr pixels using inverse-variance weights, including the variance of bilinear interpolation. Losslessly compressed FITS products retain validity, observed support, contribution counts, wavelength, bandwidth, and WCS. Database evidence records exact exposure timestamps separately from week boundaries.

Comparisons use successive available completed weeks, with gaps allowed. Registration is measured in 256-pixel native-grid patches. A patch needs at least 64 shared valid pixels, at least 90% valid pixels among jointly observed pixels, measurable spatial structure, and a residual no greater than 0.5 native pixels. Rejected patches contribute no comparison coverage. These visualization thresholds are not scientific certification. Zodiacal-light backgrounds are not subtracted.

Each atlas version and wavelength keeps the first accepted pair's first/99th-percentile linear brightness scale. Both pair layers use the same shared validity mask. Sparse HiPS resources contain 512-pixel PNG tiles at orders 3–6, an order-3 Allsky overview, properties, a coarse tile MOC, and detailed coverage metadata. The alpha mask is authoritative; the MOC is a conservative tile-level summary.

HiPS PNG layout rotates the nested HEALPix grid into FITS tile orientation and reverses the FITS rows, giving a transposed nested index array. Parent tiles follow the same orientation. The tile encoding version participates in comparison IDs, allowing corrected export revisions without changing calibrated weekly mosaics or overwriting published assets.

`atlas_sources`, `sky_mosaics`, `sky_comparisons`, and `sky_bookmarks` are additive Drizzle-managed tables. Only complete uploads receive catalog rows. A database advisory lock serializes publication for an atlas version. Transient failures leave inputs retryable and preserve existing ready comparisons. Deterministic revisions retain previous comparisons and shared links when late data arrives. Published revisions of the same upstream exposure are not counted twice.

The Mode choices in the main menu switch between Free Exploration and SPHEREx Analysis without moving the camera. Free Exploration shows only the DSS2 reference background, with bookmarks, grid, pan, and zoom still available. It hides SPHEREx layers, coverage outlines, wavelength and period controls, comparison details, and the timeline. Catalog and comparison requests are skipped or canceled in this mode. Returning to analysis loads the selected comparison and leaves blinking paused. This is visual comparison for investigating possible motion, not automatic moving-object detection.

## Interfaces And URLs

`mode=explore` opens the reference-only view; `mode=spherex` enables the analysis controls. Free Exploration is the default for links without a mode.

- `/api/sky/map/catalog` returns bookmarks, wavelengths, and neighboring ready weekly pairs.
- `/api/sky/map/<comparison-id>` returns layer roots, boundaries, calibration, shared coverage, registration, and exposure evidence.
- `/api/sky/hips/<comparison-id>/<a-or-b>/<resource>` validates published resources and reads private storage with server-side credentials. Immutable assets are cached for one year. Valid empty tile requests outside coverage return transparent pixels.
- New map links contain `comparison`, `freq`, `ra`, `dec`, and `fov`. Camera movements update history without reloading the map.
- Links containing explicit `frameA` and `frameB` continue to use the original observation viewer and APIs.

The browser loads Aladin only after mounting. The reference background remains navigable through missing catalog data or image failures. Both bounded northern comparison pyramids are checked and preloaded before blinking; their rendering uses progressive HiPS levels. Loaded layers are reused when returning from Free Exploration to the same comparison. Viewport coverage is an approximate screen-sampled fraction calculated only while the details panel is visible. Camera URL and coverage updates wait for a 100 ms pause in movement; the map itself moves immediately. The coverage mask is decoded once per loaded comparison, and catalog queries run concurrently. Full-sky reference imagery does not imply full-sky SPHEREx coverage. The corner logo is hidden. Aladin is credited in About, and its LGPL/GPL notices and upstream source are linked from the evidence panel.

## Rollout

Apply migrations before running the atlas workflow. Deployment does not run migrations automatically. Verify a local bootstrap spanning at least two completed weeks with real shared coverage. Apply the production migration separately, deploy the viewer, manually run the production pipeline until the selected weeks are completely assessed, and verify the production catalog and imagery before the first scheduled run. The workflow is enabled for Monday 00:00 UTC (08:00 Singapore time). Existing `sky/` and `spherex/` observations remain available throughout rollout. A successful capped run can still leave deferred inputs; inspect the summary rather than treating a green job as complete coverage.

Validation covers native spectral WCS, pixel masking, weighted mosaics, registration, week boundaries, source deduplication, late revisions, immutable resource paths, S3/Postgres failures, and both old and new catalog interfaces. Browser verification covers map navigation, bookmarks, share links, blink readiness, missing coverage, and recoverable errors.

The October 9, 2026 local bootstrap used complete SIA results for July 20–August 3, 2026: 419 distinct upstream revisions. Both completed weeks produced mosaics for both wavelengths. The July 20/July 27 pair retained 49 registered patches per wavelength, with 27.3% shared atlas coverage at 0.910 µm and 25.9% at 0.931 µm. A rerun skipped all 419 assessments and produced no duplicate products. Local browser checks verified bookmark navigation, both wavelengths, manual switching, active-tab blink, evidence, and recovery from a blocked comparison image. Phone-sized layout, keyboard navigation, reduced-motion behavior, and polar navigation were checked; physical touch input remains unverified.

References: [Aladin API](https://aladin.cds.unistra.fr/AladinLite/doc/API/), [HiPS Recommendation](https://www.ivoa.net/documents/HiPS/20170519/REC-HIPS-1.0-20170519.pdf), [SPHEREx QR3](https://irsa.ipac.caltech.edu/data/SPHEREx/docs/overview_qr.html).
