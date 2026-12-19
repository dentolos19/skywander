# 0090. Keep A Fixed Wavelength Range Across Timeline Dates

- Status: Accepted
- Date: 2026-11-15
- Partially Supersedes: The two-preset restriction and detector-1 availability scope in [0076](0076-dr1-and-qr3-image-discovery.md) and [0077](0077-coverage-aware-region-selection.md). The DR1/QR3 union, quality rules, bounded discovery, and generation-scoped timelines remain.

## Context

SPHEREx wavelength varies across a detector. A narrow wavelength selection often produces strips inside a requested field. The user requested more wavelength choices and wider ranges, with the same selected range across all timeline dates. Broader visual coverage must retain real masks and must not imply identical per-pixel wavelengths or calibrated temporal photometry.

## Decision

Retain the two original presets, add six narrow presets spanning the other detector bands, and offer six detector-wide ranges, the full 0.750–5.000 µm interval, and bounded custom ranges. Encode custom bounds canonically as `L.LLL-H.HHHum` in the existing `freq` contract. This keeps the range in request/cache identity, storage-safe IDs, shared URLs, and immutable snapshot metadata without a database migration. Preset mappings stay immutable within a processing version.

Discover candidates across all matching detectors. The browser requests availability for its selected range; changing that range invalidates old availability. Keep the selected range when no dates match rather than silently changing it. Freeze one range before processing and use it for every daily snapshot. Retain per-pixel wavelength provenance and all quality gates. Wider selection remains a qualitative mixed-wavelength visualization, not a common effective passband.

Use processing version 12 to reject older worker images that cannot interpret the expanded contract. Deploy app and containers together after draining incompatible workers. Historical committed imagery remains readable, and old requests are not rewritten or automatically rerun.

### Alternatives Considered

- More narrow choices alone leave wavelength-strip coverage unchanged.
- Automatically widening each date independently could make the timeline compare different selected intervals.
- Separate numeric fields throughout request/storage contracts would duplicate the existing wavelength identity; canonical bounded range IDs fit the current pipeline.

## Consequences

Broader ranges may increase coverage, source counts, transfer costs, and processing time; existing budgets still apply. Real coverage gaps remain. Identical bounds do not guarantee identical sampled wavelengths between dates. No cache deletion, metadata backfill, database migration, or image preprocessing is required. See the [range specification](../references/specifications.md#wavelength-range-selection).

### Status Notes

Implemented locally; not deployed.

### References

- [Official Detector And Spectral Data Description](https://caltech-ipac.github.io/spherex-archive-documentation/spherex-data-products/).
- [Request Wavelength Validation](../../src/lib/atlas/wavelengths.ts).
- [Worker Range Validation](../../src/backend/config.py).
