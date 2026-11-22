# 0092. Separate Regions And Analysis Controls

- Status: Accepted
- Date: 2026-11-15
- Supersedes: The single-panel grouping in [0078](0078-available-observation-dates.md). Its availability and request contracts remain.
- Presentation Amendment (2026-11-15): The [current specification](../references/specifications.md#sky-viewer) moves the timeline to a vertical left-side rail and Escape/Share to the viewing card. The panel boundaries and scientific contracts below remain.

## Context

The toolbar accumulated region loading, date comparisons, spectra, and candidates as separate buttons, while spectral products lived inside region setup. General sky controls were split between Menu, the header, and SPHEREx View. Visitors need simpler groups and less repeated explanatory text, with analysis tools starting from the selected field.

## Decision

Separate Regions for loading and shared request results, and Analysis for View, Spectrum, Candidates, and Spectral Tools. Retain general projection, grid, and identification controls in Menu and the header. Keep SPHEREx image adjustments with View because their cuts depend on the processed image scale. Use the existing shared panel and tab primitives, with compact summaries and expandable scientific notes. Keep the timeline in a floating playback card with centered controls below its labeled dates, Escape on the left, and Share on the right. Retain those actions without dates and for spectral products; Menu offers sharing without a focused field.

Initialize region-based tools from the selected request without submitting work. Preserve pins and results through ordinary navigation, tabs, and panel closure; reset context when a different request is chosen. Give spectral-product geometry its own draft so map selection cannot overwrite an unfinished region request. Keep general sky controls available in both modes and update both interactive walkthroughs alongside these controls.

### Alternatives Considered

Keeping every tool as a toolbar popup retains the navigation clutter the user asked to simplify. Keeping spectral products inside Regions mixes loading with interpretation. A separate general Tools panel adds a navigation destination the user chose to remove. Moving SPHEREx image adjustments into general controls would imply reference-image support that the current processed-PNG cuts do not provide.

## Consequences

Visitors load observations in Regions and interpret them in Analysis. There is a clear panel boundary, made explicit by the shared region summary and Change action. Stateful analysis content must remain mounted when hidden without taking focus or responding to closed-panel interactions. No new dependency, scientific algorithm, API route, database migration, or worker configuration is introduced. Existing public request, generation, and product identities remain valid.

### Status Notes

Implemented locally; not deployed.

### References

- [Sky Viewer Specification](../references/specifications.md#sky-viewer).
- [Viewer Usage](../guides/development.md).
- [Position Spectra](0086-position-spectra-and-time-exploration.md).
- [Scientific Products](0087-on-demand-scientific-product-jobs.md).
- [Mode Walkthroughs](0091-optional-mode-walkthroughs.md).
