# 0121. Color Previews and a Second Name Lookup

- Status: Accepted
- Date: 2026-12-23
- Amendment: The "first answer wins" rule for unknown names is superseded by [ADR 0122](0122-opening-view-and-label-density.md).
- Supersedes: The survey and source decisions in [ADR 0070](0070-library-preview-mosaics.md). Its framing and scrolling decisions remain, as does the cache in [ADR 0071](0071-library-thumbnail-cache.md).

## Context

Skywander now leads with exploring ([0120](0120-skywander-rebrand.md)), but both ways into the sky depended on one outside service each.

- Library previews were grey, because CDS's color service timed out when [0070](0070-library-preview-mosaics.md) was written. It now answers in one to four seconds. Constellation previews showed a dark patch of sky, because a figure spans far more than a photo can.
- Typed names went only to CDS Sesame. CDS redirects to mirrors, and on December 23, 2026 those often did not answer, so a lookup ended after 15 seconds with nothing.
- A link with one unusable value, such as a mistyped mode or region ID, answered with a server error.

## Decision

- **Previews**: The server asks CDS `hips2fits` for DSS2 color first, for 15 seconds, then NASA SkyView for the red-band image. The stand-in is cached for a day instead of 30, so color returns by itself. The address moves to `/api/sky/previews/v2/`, and `v1` serves the same images for pages that are still open. Constellation cards draw the bundled figure lines and request no image.
- **Names**: The browser asks Sesame and this site at the same time, and the first answer wins. `GET /api/sky/lookup` asks NASA's MAST archive, which does not answer browsers directly. It uses the existing `THROTTLE` binding, counted separately from spectra.
- **Links**: `parseMapSearch` replaces each unusable value with its default and keeps the rest.

### Alternatives Considered

- **Asking MAST only after Sesame fails.** Visitors would still wait 15 seconds first.
- **SIMBAD TAP for names.** It needs exact catalog spelling, and SIMBAD was unavailable that day too.
- **An error page for bad links.** The sky is still useful without the broken value.

## Consequences

- Typed names reach NASA MAST through the Worker as well as CDS. No visitor address is sent to MAST.
- The first answer also wins when it is "unknown", so a name only the slower service knows is reported as unknown.
- Identify Object still depends on SIMBAD alone when no bundled object is near.
