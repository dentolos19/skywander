# 0093. Run Candidate Searches As Independent Products

- Status: Accepted
- Date: 2026-11-15
- Partially Superseded: Historical-data adapters by [0095](0095-retire-historical-data-adapters.md), November 15, 2026. The original decision below is retained as history.
- Amendment: Candidate products are versioned independently of image products under [0100](0100-uncertainty-aware-motion-candidates.md).
- Supersedes: The inline detection lifecycle in [0057](0057-isolated-candidate-work.md). Its bounded processing, quality checks, and historical evidence remain.

## Context

Region loading currently waits for optional detection and shares its remaining budget. A usable timeline may contain too few independent exposures for a search, and short narrow-band defaults can make this more likely. The user requested explicit candidate processing like the spectral tools.

## Decision

Queue candidate searches as another kind in the existing immutable product queue and five-container pool. Bind each job to one committed generation and copy its frozen source inventory into the job before admission. Persist inventories with new generations, backfill historical inventories only when their fingerprints match, and require reloading an unverifiable historical generation. Never rediscover a different set of observations under an existing generation.

Keep bounded individual-exposure preview preparation in region loading, without source extraction, track association, or ranking. Publish candidate runs and their job result in the same fenced transaction. Preserve legacy runs and generation-scoped cutout authorization. Give searches their own progress, cancellation, retry accounting, and explicit run action.

Default new fields to the full supported wavelength range and prefer an available interval with at least three metadata matches across multiple dates. Preserve explicit dates and benchmark settings. Counts remain advisory: usable pixels, independent exposures, and actual moving objects are not guaranteed.

### Alternatives Considered

A separate queue and container pool would duplicate existing lifecycle machinery and bypass the shared concurrency limit. Continuing inline detection retains the image-publication delay. Reusing a mutable request inventory after refresh would mix generations and invalidate the displayed evidence.

## Consequences

Deploy the additive migration and compatible worker before admitting candidate products. Legacy imagery and candidate evidence remain readable. Candidate processing consumes its own bounded public attempt and competes for the same five slots. A skipped or incomplete search is distinct from a successful search finding no candidates. No automatic candidate job is submitted when a region loads.

### Status Notes

Implemented locally; not deployed.

### References

- [Scientific Product Jobs](0087-on-demand-scientific-product-jobs.md).
- [Candidate Detection Specification](../references/specifications.md#candidate-detection).
- [Worker Operations](../../src/backend/README.md#candidate-detection).
