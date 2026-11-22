# 0077. Guide Region Selection With Archive Availability

- Status: Accepted
- Date: 2026-11-14
- Partially Superseded: [0090](0090-fixed-wavelength-ranges.md) replaces the detector-1/two-preset restriction with selected-range availability across matching detectors.
- Partially Superseded: [0078](0078-available-observation-dates.md) replaces the manual browser date-entry fallback with required available-date choices. The metadata lookup decision below remains accepted.
- Supersedes: The form's count-only lookup under [0064](0064-pre-submit-photo-count-and-time-range.md). The existing estimate API mode remains supported.
- Partially Superseded: [0082](0082-s3-observation-index.md) replaces the live IRSA discovery/availability provider with a Neon index of public S3 metadata. The original rationale and remaining contracts are preserved below.

## Context

A zero count for the selected dates gives visitors no indication of when their region was observed. Starting an empty processing job consumes public attempt quota. Metadata can identify candidate dates without reading FITS data or starting a Container, but image-wide spectral bounds cannot certify the wavelength at each requested pixel. TAP and SIA indexing can differ briefly after an archive release.

## Decision

Extend the estimate route with a geometry-only `coverage=1` mode. Query the four collections from [0076](0076-dr1-and-qr3-image-discovery.md), using the region's enclosing circle and detector-1 spectral-image metadata over all available observation dates. Group matches into UTC dates and the two supported wavelength presets. The form offers available-date selection, a latest-date action, and per-wavelength counts for the chosen date range. Visitors retain manual date entry and submission if the lookup is unavailable.

Reuse the existing advisory lock, a 30-second upstream deadline, and five-minute private response caching. Bound the lookup to 50,000 metadata rows and a 4 MiB parsed response. Request one extra row and reject overflow rather than describe a partial lookup as complete or empty. Geometry changes cancel stale browser lookups; date changes use the downloaded metadata instead of querying IRSA again.

### Alternatives Considered

- Automatically expanding every processing request spends quota and can exceed the 31-day processing limit.
- Downloading/calibrating FITS during selection can determine pixel-level wavelength coverage, but adds processing and transfer costs before submission.
- A local archive mirror introduces a separate indexing and update system unnecessary for this bounded lookup.

## Consequences

Visitors can choose observed dates without trial-and-error processing. The UI must label results as archive footprint matches, retain uncertainty about usable pixels and possible SIA indexing delay, and distinguish lookup failure from genuine zero matches. Dense regions exceeding the bound require a smaller region or manual selection. All 102 spectral channels remain outside the current two-preset implementation.

### Status Notes

Verified locally on November 14, 2026 with live archive data and browser interaction; not deployed. See the [loading record](../guides/development.md).

### References

- [IRSA Data Access And Indexing Delay](https://caltech-ipac.github.io/spherex-archive-documentation/spherex-data-access/).
- [Region Guidance Specification](../references/specifications.md#region-request-guidance).
