# 0079. Prepare Baseline-Spanning Exposure Previews Before Candidate Search

- Status: Accepted
- Date: 2026-11-15
- Supersedes: The first-150-only playback preparation order in [0068](0068-region-exposure-playback.md). Candidate search and publication fencing remain unchanged.

## Context

The public R Draconis-centered generation contains six cumulative dates, but its saved exposure checkpoint contains only two observations 129 seconds apart. Candidate preparation and extraction shared one sequential pass, so optional work could consume its deadline before preparing a useful time baseline.

## Decision

Prepare a bounded general exposure preview before candidate extraction. Prioritize the chronological endpoints and then fill temporal gaps across the frozen inventory, attempting at most 12 sources. Exclude fully masked frames, keep frames in observation-time order, and checkpoint usable progress at 2, 4, 8 and completion under existing immutable run/count keys. All reads, uploads, lease checks and deadlines remain charged to the existing request budgets.

Keep candidate search separate, with its original earliest-150 inventory limit and truthful complete, incomplete, skipped and failed outcomes. Add optional inventory and attempted-source counts to the exposure metadata; older generations remain readable without inventing those counts. Advance scientific processing identity to version 9 so the changed evidence selection does not masquerade as version-8 output. No schema migration is needed.

### Alternatives Considered

Keeping the original sequential pass can preserve an early pair that does not represent the requested dates. Raising the detector deadline or processing every source increases public resource consumption without guaranteeing useful preview progress. A small independent pass addresses the playback problem within existing limits.

## Consequences

Candidate time can decrease by the bounded preview work. Sampling endpoints does not guarantee common usable pixels, equal wavelengths, coverage of a named object, or a detection. The UI must show actual timestamps, wavelength differences, missing pixels and sampled/prepared counts. Existing immutable generations are not backfilled; a compatible new request is required for the new preparation order. Drain older workers before version-9 admission.

### Status Notes

Implemented locally on November 15, 2026; not deployed.

### References

- [Playback Specification](../references/specifications.md#region-exposure-playback).
- [Preview Preparation](../../src/backend/detect_candidates.py).
- [Exposure Serialization](../../src/backend/region_exposures.py).
