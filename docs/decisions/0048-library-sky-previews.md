# 0048. Library Sky Previews

- Status: Superseded in part by 0070
- Date: 2026-11-09

## Context

Free Exploration needs a categorized Library of known objects, with an image preview for every catalog position. The existing bundled catalog already provides categories and coordinates. Wikipedia enrichment remains optional and cannot supply an image for every entry. The CDS cutout hosts timed out locally, consistent with the connectivity issue recorded in [ADR 0029](0029-dss2-mast-mirror.md).

## Decision

Keep the catalog, categories, and selection behavior defined by [ADR 0009](0009-custom-celestial-object-exploration.md). Request color DSS sky previews directly from the documented STScI/MAST JPG cutout service using bundled coordinates, bounded angular sizes, and a fixed pixel size. Render only a page of cards at a time, lazy-load images, and keep selection available when an image fails.

This supplies actual reference sky fields without maintaining another object/photo catalog or changing the SPHEREx pipeline. Large constellation previews show their central field rather than claiming to depict the entire constellation.

### Alternatives Considered

The existing Wikipedia gallery provides article illustrations but has incomplete coverage and adds article and gallery requests per card. CDS HiPS2FITS supports coordinate cutouts, but neither documented host was reachable locally. A separate checked-in image collection would require image selection, licensing records, and continuing maintenance.

## Consequences

Library previews depend on an additional public STScI endpoint. Image failure leaves a labeled fallback and usable navigation. The images are static reference fields, without constellation lines or SPHEREx coverage or detection claims. Catalog selection and full constellation framing remain local. The Library is available only in Free Exploration.

### Status Notes

Superseded in preview service and card loading by [ADR 0070](0070-library-preview-mosaics.md); catalog and navigation decisions retained.

### References

- [Library Behavior and Acceptance](../references/specifications.md#celestial-objects).
- [Viewer Controls](../guides/development.md).
- [MAST DSS Cutout API](https://outerspace.stsci.edu/spaces/MASTDATA/pages/176435492/Photographic+Sky+Surveys).
- [DSS Acknowledgments](https://archive.stsci.edu/dss/acknowledging.html).
