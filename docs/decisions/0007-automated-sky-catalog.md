# 0007. Automated QR3 datasets and a database catalog

- Status: Superseded in part by 0008
- Date: 2026-10-11
- Retirement amendment: [0044](0044-retire-preprocessing-paths.md) retires fixed-field processing and observation APIs. This record preserves their historical scientific and publication rationale.
- Storage amendment: [ADR 0013](0013-dedicated-atlas-bucket.md) replaces the retained R2 provider and single-bucket placement with private Neon buckets.
- Naming amendment: [ADR 0014](0014-atlas-table-names.md) renames the retained `sky` table to `atlas_observations`.
- Workflow amendment: [ADR 0015](0015-combined-release-workflow.md) combines deployment and ingestion in one workflow with separate jobs.
- Execution amendment: [0037](0037-remove-actions-image-pipeline.md) removes GitHub Actions image processing. Scientific contracts below remain historical context for the retained processing code.
- Supersedes: Ingestion, publication, spectral lookup, and alignment implementation details in [0002](0002-fits-fetched-on-demand-from-irsa.md), [0003](0003-python-pipeline-separate-from-web-app.md), [0004](0004-r2-for-pipeline-outputs.md), [0005](0005-wcs-wave-interpolation-for-wavelength.md), and [0006](0006-wcs-reprojection-for-alignment.md). Python/TypeScript separation, R2 storage, and WCS reprojection remain.

## Context

The fixed-pair prototype needed to grow into repeatable discovery across configured regions and source revisions. IRSA cutout requests had blocked real publication. The viewer also needed to select compatible observations without losing previous evidence when a source was reprocessed or a run failed.

## Decision

Discover QR3 products through IRSA SIA, read source sections anonymously from public S3, and crop locally while preserving native calibration. Use independently published datasets in Postgres as the catalog, with private immutable assets served through the app. Run scientific ingestion separately through GitHub Actions.

Public source reads remove the failing cutout-generation dependency while retaining archive discovery metadata. Database assessments make accepted, rejected, and retryable work distinguishable across runs. Retained revisions and upload-before-publication protect saved evidence from later processing and partial failures.

Use native spectral WCS and validity-aware reprojection so calibration-table differences and missing pixels are handled without the original interpolation shortcuts. Persist compatible registration and brightness settings so later runs do not make each dataset look different merely by changing display calibration.

Cache verified source cutouts while rerunning discovery. This reuses expensive reads without hiding late releases behind stale search results.

### Alternatives Considered

The previous IRSA cutout path depended on an unavailable upstream service. The fixed-pair uploaded-manifest catalog did not provide the per-source assessment history and selectable dataset catalog required by the expanded workflow. Discarding every source read reduced retained storage but made repeated processing download the same inputs again.

These comparisons explain the recorded transition. The repository does not record a broader database or execution-platform evaluation.

## Consequences

Ingestion and serving now depend on database schema, publication locks, private storage, and compatible revision identities. Cache verification and source allowlisting add processing responsibilities. Retaining evidence increases storage use but makes reruns and saved comparisons traceable. Visualization checks still do not certify identical wavelengths everywhere or detect motion.

### Status Notes

Accepted for the retained observation catalog. [ADR 0008](0008-weekly-sky-map.md) supersedes the default product and rollout schedule. Date note: Documentation revised 2026-10-11; supersession of ADRs 0002–0006 was recorded on 2026-10-08.

### References

- [Observation catalog and source contracts](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#observation-catalog-and-source-contracts).
- [Processing and publication](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#data-pipeline).
- [Historical implementation](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#historical-implementation-notes).
- [Publication session decision](0010-session-bound-pipeline-publication.md).
