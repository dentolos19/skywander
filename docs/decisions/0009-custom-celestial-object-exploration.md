# 0009. Custom celestial-object exploration

- Status: Accepted
- Date: 2026-10-11

## Context

Visitors need to search and identify known stars, deep-sky objects, and constellations on the persistent map. The user requested custom controls instead of Aladin Lite's native controls, responsive details, and independent label layers. Exploration must work without a weekly SPHEREx comparison.

## Decision

Use app-owned controls and details with a pinned, bundled celestial catalog for map labels, typeahead, and constellation navigation. Supplement that catalog with remote name resolution, nearest-object identification, and optional article enrichment.

Custom controls implement the user's chosen layout and interaction while keeping exploration integrated with the rest of the viewer. Bundled coordinates make labels and typeahead independent of per-keystroke remote requests and selected imagery. Optional enrichment keeps catalog facts useful when descriptions or images fail to load.

### Alternatives Considered

Aladin's native controls were available, but the user explicitly chose app-owned controls. Remote lookups cover objects beyond the bundle and complement local exploration; relying on them for all labels and suggestions would make those interactions depend on provider availability.

## Consequences

The app owns category definitions, overlap handling, hit targets, accessibility, and catalog updates. Bundled coverage is curated rather than complete, and its license notice must be retained. Additional lookups and enrichment depend on external providers and browser CORS behavior. Reference identification does not establish a detection in SPHEREx imagery.

### Status Notes

Implemented locally. Date note: 2026-10-11, recorded retrospectively from the Celestial Objects and Sky Viewer tasks.

### References

- [Celestial-object behavior](../references/specifications.md#celestial-objects).
- [Object modules and validation](../references/specifications.md#object-exploration-modules-and-validation).
- [Shared URLs](../references/specifications.md#shared-urls-and-interfaces).
- [Persistent sky map](0008-weekly-sky-map.md).
