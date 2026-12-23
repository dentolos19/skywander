# 0070. Library Preview Mosaics

- Status: Accepted
- Date: 2026-11-14
- Amendment: Direct browser-to-SkyView delivery is superseded by [ADR 0071](0071-library-thumbnail-cache.md); survey, framing, and scrolling decisions remain.
- Amendment: The red-band survey and SkyView source are superseded by [ADR 0121](0121-color-previews-and-second-name-lookup.md); framing and scrolling decisions remain.
- Supersedes: Preview-service and card-loading decisions in [ADR 0048](0048-library-sky-previews.md).

## Context

Library star previews used 0.2° fields, which let photographic glare fill the card. The STScI color JPG service also returned black tile gaps for objects including Canopus, Vega, and Capella. Wider fields improve framing but do not remove the service's mosaic gaps. CDS HiPS2FITS endpoints timed out during the local investigation. The user also requested continuous scrolling instead of page controls.

## Decision

Use NASA SkyView's direct JPEG endpoint for DSS2 red-band reference mosaics. Use wider fields, matched image and angular aspect ratios, and uncropped rendering. Keep catalog positions and navigation local. Append cards in small batches near the end of the scroll area, with lazy images and a keyboard-accessible manual fallback.

The single-band previews trade color for a working mosaic source. They retain actual survey pixels rather than filling gaps with invented content. This change does not alter the viewer's DSS2 Color background or SPHEREx pipeline. Implementation parameters and acceptance checks live in the [Library specification](../references/specifications.md#celestial-objects).

### Alternatives Considered

Keeping the STScI color endpoint with wider framing leaves black gaps in some returned JPEGs. CDS HiPS2FITS would preserve color but was unreachable locally. A maintained collection of curated object photographs would add image selection, licensing records, and incomplete catalog coverage.

## Consequences

Previews depend on NASA SkyView availability and rendering latency. They are monochrome; bright-star saturation and photographic plate seams remain possible. Skeletons cover loading, and image failures retain usable selection. Continuous scrolling avoids repeated page changes without requesting every image when Library opens. No backend, storage, or scientific product contract changes are required.

### Status Notes

Implemented locally; production rollout not verified.

### References

- [NASA SkyView Batch Interface](https://skyview.gsfc.nasa.gov/current/docs/batchpage.html).
- [NASA SkyView Query Fields](https://skyview.gsfc.nasa.gov/current/help/fields.html).
- [Library Specification](../references/specifications.md#celestial-objects).
- [Viewer Usage](../guides/development.md).
