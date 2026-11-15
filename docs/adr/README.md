# Architectural decision records

ADRs explain significant choices and their tradeoffs for future maintainers. Use the lightweight [Nygard format described by adr.github.io](https://adr.github.io/adr-templates/), with a date and a short alternatives section. See [the ADR overview](https://adr.github.io/) and [Nygard's original guidance](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions.html).

## ADRs and specifications

An ADR records what we chose and why, including the problem, alternatives, and tradeoffs. A specification describes how to implement and verify that choice, including behavior, components, interfaces, data flow, and tests. Link the two documents. Keep implementation checklists in the spec; include technical details in the ADR when they explain the choice or its consequences.

For example, [ADR 0010](0010-session-bound-pipeline-publication.md) explains why publication needs a direct database session instead of transaction pooling or automatic reconnection. The [session specification](../specs.md#publication-sessions-and-failure-handling) describes direct-host conversion, a 30-second idle heartbeat, failure handling, and the tests for hostname conversion, cleanup, and lock lifetime.

## When to write one

Write an ADR while a task chooses or changes system boundaries, dependencies, storage/data models, public contracts, deployment, security, or reliability. Describe one decision per record. Ordinary fixes, refactoring that preserves architecture, and styling changes need the relevant docs/specs instead.

Read related records first. Start from [template.md](template.md), choose the next unused four-digit number, and save `NNNN-short-decision-title.md`. Keep records short and include only alternatives actually considered or supported by evidence. Link code, docs, or tests that explain the decision. For retrospective records, distinguish the recording date from the original decision date and do not invent past deliberations.

## Status and history

- Use Proposed for an unresolved choice and Accepted for a choice made within the authorized task or already implemented. Acceptance does not mean production rollout is complete.
- Use Rejected for a proposal not adopted, Deprecated for a retired decision without a replacement, and Superseded for a decision replaced by another ADR.
- Replace an accepted decision with a new numbered ADR. Link the old record to the replacement and the replacement to the old record. Keep the original context and rationale.
- Never reuse numbers or delete decision history. Small factual corrections, links, and status updates may be made in place. Update affected specs and operational docs alongside the ADR.

The October 11, 2026 editorial revision reorganized the existing decisions without choosing new approaches. Implementation details moved to [the current specification](../specs.md) or its [historical notes](../specs.md#historical-implementation-notes). Original decision dates are identified as unknown where the records did not supply them.

## Decision log

| Record                                                | Current scope                                                                                                                                                                        |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [0001](0001-no-automated-detection-for-october.md)    | No automated detection; status fields now follow 0007/0008.                                                                                                                          |
| [0002](0002-fits-fetched-on-demand-from-irsa.md)      | Historical IRSA fetch decision, superseded by 0007.                                                                                                                                  |
| [0003](0003-python-pipeline-separate-from-web-app.md) | Historical container/manifest design, superseded by 0007. Python/TypeScript separation remains.                                                                                      |
| [0004](0004-r2-for-pipeline-outputs.md)               | Historical publication contract superseded by 0007; provider choice superseded by 0013.                                                                                              |
| [0005](0005-wcs-wave-interpolation-for-wavelength.md) | Historical wavelength lookup, superseded by 0007.                                                                                                                                    |
| [0006](0006-wcs-reprojection-for-alignment.md)        | Historical alignment implementation, superseded by 0007. WCS reprojection remains.                                                                                                   |
| [0007](0007-automated-sky-catalog.md)                 | Retained observation catalog; default product follows 0008, table names follow 0014.                                                                                                 |
| [0008](0008-weekly-sky-map.md)                        | Persistent sky map and completed-week comparisons.                                                                                                                                   |
| [0009](0009-custom-celestial-object-exploration.md)   | Custom object exploration with bundled labels and optional remote lookups.                                                                                                           |
| [0010](0010-session-bound-pipeline-publication.md)    | Direct database sessions and idle heartbeats for publication locks.                                                                                                                  |
| [0011](0011-automatic-pipeline-catch-up.md)           | Automatic continuation of capped source assessments until the backlog is drained.                                                                                                    |
| [0012](0012-workflow-timeouts.md)                     | Workflow timeouts omitted; replaces the custom limit in 0011.                                                                                                                        |
| [0013](0013-dedicated-atlas-bucket.md)                | Dedicated private Neon atlas bucket, superseded by 0052; fallback superseded by 0016.                                                                                                |
| [0014](0014-atlas-table-names.md)                     | Atlas catalog table names with a data-preserving rename migration.                                                                                                                   |
| [0015](0015-combined-release-workflow.md)             | CI-safe local services; combined workflow superseded by 0023.                                                                                                                        |
| [0016](0016-strict-storage-buckets.md)                | Strict bucket routing, superseded by 0052; the no-fallback rule remains.                                                                                                             |
| [0017](0017-root-atlas-keys.md)                       | Atlas version directories at the bucket root, with existing objects and references moved together.                                                                                   |
| [0018](0018-event-driven-ingestion.md)                | Push/manual ingestion without a schedule, retaining catch-up and reusable caches.                                                                                                    |
| [0019](0019-replace-active-workflows.md)              | Active workflow cancellation; generation-only input superseded by 0023.                                                                                                              |
| [0020](0020-latest-valid-atlas-snapshots.md)          | Latest-valid-pixel atlas snapshots and a daily timeline slider, integrated from the image-pipeline branch.                                                                           |
| [0021](0021-branch-workflow-concurrency.md)           | Workflow-and-branch concurrency with cancellation of active runs in the same branch.                                                                                                 |
| [0022](0022-moving-object-regions.md)                 | Opt-in moving-object regions with partial exposure frames and JPL known-object predictions.                                                                                          |
| [0023](0023-separate-generation-workflow.md)          | Independent deployment and generation workflows with generation-only catch-up.                                                                                                       |
| [0024](0024-anchor-relative-registration.md)          | Anchor-relative moving-object coverage and comparison evidence.                                                                                                                      |
| [0025](0025-moving-frame-retries.md)                  | Persistent coverage-dependent retries that preserve capped ingestion progress.                                                                                                       |
| [0026](0026-cloudflare-cli.md)                        | Cloudflare CLI configuration and deployment with an app-only secrets file.                                                                                                           |
| [0027](0027-migrate-before-deployment.md)             | Apply database migrations inside the deploy recipe before uploading the Worker.                                                                                                      |
| [0028](0028-all-sky-default-view.md)                  | Aitoff all-sky default and reset view with a 360° camera URL limit.                                                                                                                  |
| [0029](0029-dss2-mast-mirror.md)                      | Direct MAST mirror for the DSS2 Color reference background.                                                                                                                          |
| [0030](0030-selectable-map-projection.md)             | Selectable spherical and all-sky projections, persisted in shared URLs.                                                                                                              |
| [0031](0031-resumable-discovery.md)                   | Durable complete-window discovery and fixed refresh horizons.                                                                                                                        |
| [0032](0032-committed-registration.md)                | Committed moving-reference pixels, replay order and disposable checkpoints.                                                                                                          |
| [0033](0033-independent-generation-workloads.md)      | Preserved generation, independent workloads and explicit weekly maintenance.                                                                                                         |
| [0034](0034-bounded-atlas-cells.md)                   | Bounded cell layers, stable bands and shared immutable PNGs.                                                                                                                         |
| [0035](0035-on-demand-spherex-regions.md)             | Accepted viewer-requested regions and region-aware cached generations; rollout pending.                                                                                              |
| [0036](0036-on-demand-python-jobs.md)                 | Rejected GitHub Actions execution proposal; original rationale retained.                                                                                                             |
| [0037](0037-remove-actions-image-pipeline.md)         | Removed GitHub Actions image processing and disabled hosted generation.                                                                                                              |
| [0038](0038-cloudflare-region-worker.md)              | Cloudflare Containers for the durable Python worker.                                                                                                                                 |
| [0039](0039-on-demand-only-viewer.md)                 | On-demand Analysis form, cached regions in Layers, and no default legacy imagery.                                                                                                    |
| [0040](0040-public-region-directory.md)               | Public Processing and Cached directory; Layers controls published footprint highlights.                                                                                              |
| [0041](0041-retire-preprocessed-viewer.md)            | Removed the preprocessed individual-observation frontend; old frame links open the atlas.                                                                                            |
| [0042](0042-public-region-cancellation.md)            | Public cancellation and a bounded Failed / Canceled region directory.                                                                                                                |
| [0043](0043-region-quota-scope-and-reset.md)          | Production quota reset details and a trusted development-only rolling-quota exemption.                                                                                               |
| [0044](0044-retire-preprocessing-paths.md)            | Retired fixed-field processing and legacy app APIs; fixed-table retention superseded by 0053.                                                                                        |
| [0045](0045-development-container-ca.md)              | Optional development-only container CA at startup, with production trust unchanged.                                                                                                  |
| [0046](0046-bounded-worker-pool.md)                   | Bounded five-slot Container pool for concurrent region requests.                                                                                                                     |
| [0047](0047-region-work-budgets.md)                   | Larger bounded region workloads and explicit recovery of limited requests.                                                                                                           |
| [0048](0048-library-sky-previews.md)                  | Categorized Free Exploration Library; preview service and card loading superseded by 0070.                                                                                                            |
| [0049](0049-active-worker-supervision.md)             | Continued supervision of healthy queued work without a fixed queue-lifetime cutoff.                                                                                                  |
| [0050](0050-versioned-region-jobs.md)                 | Explicit scientific versions on durable jobs and inventories, with incompatible work rejected.                                                                                       |
| [0051](0051-generation-scoped-timelines.md)           | Complete single-generation timelines for current and historical shared snapshots.                                                                                                    |
| [0052](0052-private-main-bucket.md)                   | One private `main` bucket for on-demand products and a coordinated `atlas` retirement.                                                                                               |
| [0053](0053-retire-legacy-catalog.md)                 | Retired seven preprocessing-only tables while retaining on-demand source and snapshot tables.                                                                                        |
| [0054](0054-request-scoped-candidate-detection.md)    | Candidate detection inside the on-demand worker on full-band frames, with reported run outcomes; processing version 6.                                                               |
| [0055](0055-generation-scoped-candidate-catalog.md)   | Candidate runs and candidates stored with a committed generation; request-scoped read API.                                                                                           |
| [0056](0056-time-boxed-known-object-lookup.md)        | Time-boxed JPL known-object lookup with matched, no-match and not-completed outcomes.                                                                                                |
| [0057](0057-isolated-candidate-work.md)               | Optional candidate preparation and search isolated after imagery, with enforced wall-clock bounds; bounded cutout uploads added by 0058.                                             |
| [0058](0058-candidate-exposure-cutouts.md)            | Generation-owned aligned exposure cutouts, shared display scaling, and manual blink investigation.                                                                                   |
| [0059](0059-isolated-branch-deployments.md)           | Neon database/storage branch isolation; separate Cloudflare Workers superseded by 0061.                                                                                              |
| [0060](0060-allowlist-deployment-secrets.md)          | Upload only the five application settings while retaining provisioning credentials in local `.env`.                                                                                  |
| [0061](0061-native-worker-previews.md)                | Native Worker Previews under `tekong`, isolated Containers/DO namespaces, and preview-only routing; hostname naming now follows 0062.                                                |
| [0062](0062-stable-branch-preview-hostnames.md)       | Stable branch-named Previews under `tekong.dennise.dev`, updating one environment per branch while preserving Neon data.                                                             |
| [0063](0063-region-storage-prefixes.md)               | Region-scoped private assets with unchanged scientific identities and verified object migration.                                                                                     |
| [0064](0064-pre-submit-photo-count-and-time-range.md) | Proxied IRSA photo count and a measured time range before a region is loaded.                                                                                                        |
| [0065](0065-browser-comparison-and-display-tools.md)  | Browser-side date comparison and display adjustments using Aladin layer features.                                                                                                    |
| [0066](0066-automated-candidate-detection.md)         | Candidate detection stages, statuses and labelling; supersedes the detection policy in 0001. Region scope superseded by 0054. Renumbered from the feature branch during integration. |
| [0067](0067-run-scoped-candidate-catalog.md)          | Run-scoped candidate tables and read API, superseded by 0055. Renumbered from the feature branch during integration.                                                                 |
| [0068](0068-region-exposure-playback.md)              | Bounded generation-owned exposure playback independent of candidate detection.                                                                                                       |
| [0069](0069-retire-remaining-preprocessing-adapters.md) | Removed inactive aggregate snapshot routing, second-image export, and unused preprocessing helpers while preserving required historical-data readers. |
| [0070](0070-library-preview-mosaics.md) | NASA SkyView DSS2 red-band previews with wider framing and incremental Library scrolling. |
| [0071](0071-library-thumbnail-cache.md) | Versioned Library thumbnail URLs backed by browser and Cloudflare edge caches. |
| [0072](0072-shared-image-cache.md) | One `images` cache for reference imagery, object photos, Library previews, and published SPHEREx images. |
| [0073](0073-custom-domains-only.md) | Custom domains only; disabled workers.dev and version preview URLs. |
| [0074](0074-on-demand-spectrum-in-container-server.md) | On-demand position spectra from the container web server, with a separate `atlas-spectrum` instance, edge cache and engine version check. Renumbered from 0070 on the feature branch during integration. |
| [0075](0075-catalog-overlay-proxy.md) | Worker proxy for Gaia DR3 (ESA Gaia TAP) and AllWISE (IRSA Gator) overlays with contamination flags, a 600-source cap and a one-day edge cache. |
| [0076](0076-dr1-and-qr3-image-discovery.md) | Version-8 union of compatible DR1 and QR3 spectral images with preserved historical reads. |
| [0077](0077-coverage-aware-region-selection.md) | Bounded metadata availability for dates and supported wavelengths before submitting a region. |
| [0078](0078-available-observation-dates.md) | Fixed available-date choices required for new browser analyses, with a unified request/detail workflow. |
| [0079](0079-baseline-spanning-exposure-previews.md) | Version-9 exposure previews sample the frozen time baseline before optional candidate search. |
| [0080](0080-compatible-cross-request-comparison.md) | Bounded compatibility-checked comparison dates from other published requests and shared comparison state. |
| [0081](0081-cached-results-during-archive-outages.md) | Separate exact-field cached recovery during live availability failures, preserving the submission gate. |
| [0082](0082-s3-observation-index.md) | Public S3 header metadata indexed in Neon, with resumable maintenance and on-demand image processing. |
| [0083](0083-live-irsa-with-index-fallback.md) | Live IRSA discovery with published Neon fallback, preserving index completeness and on-demand image processing. |
| [0084](0084-explicit-observation-source-bootstrap.md) | Bounded explicit S3 source-key hints for an incomplete observation index. |
| [0085](0085-visual-exposure-arithmetic.md) | Qualitative normalized addition and signed difference of individual exposure display pixels in the browser. |
| [0086](0086-position-spectra-and-time-exploration.md) | Bounded DR1/QR3 position spectra and wavelength-matched time exploration with measurement provenance. |
| [0087](0087-on-demand-scientific-product-jobs.md) | Additive immutable scientific product jobs sharing the five-container pool, public quotas, and private publication. |
| [0088](0088-official-spectral-cube-visualization.md) | On-demand official DR1 102-channel cutouts and false-color RGB composites with coverage and source provenance. |
| [0089](0089-calibrated-epoch-subtraction.md) | Independent calibrated Level 2 epoch subtraction with PSF matching, marginal statistical variance, and quality gates. |
| [0090](0090-fixed-wavelength-ranges.md) | Narrow presets and wider/custom wavelength ranges, fixed across every date of a request-scoped timeline. |

| [0091](0091-optional-mode-walkthroughs.md) | Optional mode tours, a browser-local first-visit invitation, and replayable guidance without automatic scientific actions. |
| [0092](0092-region-analysis-controls.md) | Separate region loading and analysis, with compact shared panels and focused playback/exit/share controls. |

During the November 14 overlays integration, committed spectrum/overlay decisions retained 0074/0075. The concurrent uncommitted DR1, availability, and fixed-date decisions were renumbered 0076–0078, with their rationale and references preserved.
