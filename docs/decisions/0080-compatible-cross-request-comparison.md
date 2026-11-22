# 0080. Compare Compatible Published Snapshots Across Requests

- Status: Accepted
- Date: 2026-11-15
- Supersedes: The same-request-only comparison choice in [0065](0065-browser-comparison-and-display-tools.md). Request-scoped timelines in [0051](0051-generation-scoped-timelines.md) remain unchanged.

## Context

Each processing request is bounded to 31 days, while motion investigation may need year-separated observations such as the documented DR1 and QR3 images. Expanding every processing job to a year would increase source and public-work pressure. The app already serves immutable snapshots from committed generations independently of timeline selection.

## Decision

Offer additional comparison dates from other cached requests without merging their timelines. A read-only request/snapshot-scoped endpoint validates the selected snapshot's ownership and returns at most 100 other current-generation snapshots with matching region geometry, pixel scale, scientific processing version, wavelength preset/limits and release-family collection. An optional explicit comparison snapshot is independently checked against any committed generation of another request and returned as nullable `requested` metadata, preserving immutable shared comparisons after refresh or beyond the catalog limit. Missing or malformed compatibility metadata is not comparable. Return public metadata only and explicitly signal truncation.

The viewer may restore a shared comparison only after the compatible-date list authorizes it; arbitrary snapshot IDs in a URL never start a comparison fetch. Existing same-request date comparison remains usable when the additional list is unavailable. Share comparison settings and reference-catalog choices through validated URL state.

### Alternatives Considered

Unrestricted snapshot-ID entry could compare unrelated fields or incompatible processing. Expanding request duration would change existing budgets and still duplicate already cached work. Restricting all comparison to one request cannot expose the already available longer baseline.

## Consequences

The comparison list is another bounded read, not a new processing job or authorization bypass. Independent cumulative snapshots can have different coverage, observation mixtures and brightness scaling even when compatible; the UI must identify other requests and warn that this is visual comparison rather than calibrated subtraction or photometry. A missing compatible pair is an honest empty result. No database or storage migration is introduced.

### Status Notes

Implemented locally on November 15, 2026; not deployed.

### References

- [Comparison Catalog](../../src/lib/atlas/comparison.server.ts).
- [Comparison Controls](../../src/components/atlas-display.tsx).
- [Shared URL Contracts](../references/specifications.md#shared-urls-and-interfaces).
