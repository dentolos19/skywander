# Architectural decision records

ADRs explain significant choices and their tradeoffs for future maintainers. Use the lightweight [Nygard format described by adr.github.io](https://adr.github.io/adr-templates/), with a date and a short alternatives section. See [the ADR overview](https://adr.github.io/) and [Nygard's original guidance](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions.html).

## ADRs and specifications

An ADR records what we chose and why, including the problem, alternatives, and tradeoffs. A specification describes how to implement and verify that choice, including behavior, components, interfaces, data flow, and tests. Link the two documents. Keep implementation checklists in the spec; include technical details in the ADR when they explain the choice or its consequences.

For example, [ADR 0010](0010-session-bound-pipeline-publication.md) explains why publication needs a direct database session instead of transaction pooling or automatic reconnection. The [session specification](../specs.md#publication-sessions-and-failure-handling) describes direct-host conversion, a 30-second idle heartbeat, failure handling, and the tests for hostname conversion, cleanup, and lock lifetime.

## When to write one

Write an ADR while a task chooses or changes system boundaries, dependencies, storage/data models, public contracts, deployment, security, or reliability. Describe one decision per record. Ordinary fixes, refactoring that preserves architecture, and styling changes need the relevant docs/specs instead.

Read related records first. Start from [template.md](template.md), choose the next unused four-digit number, and save `NNNN-short-decision-title.md`. Keep records short and include only alternatives actually considered or supported by evidence. Link code, docs, or tests that explain the decision. For retrospective records, distinguish the recording date from the original decision date and do not invent past deliberations.

## Status and history

- Use Proposed for an unresolved choice and Accepted for a choice made within the authorized task or already implemented. Acceptance does not mean production rollout is complete.
- Use Rejected for a proposal not adopted, Deprecated for a retired decision without a replacement, and Superseded for a decision replaced by another ADR.
- Replace an accepted decision with a new numbered ADR. Link the old record to the replacement and the replacement to the old record. Keep the original context and rationale.
- Never reuse numbers or delete decision history. Small factual corrections, links, and status updates may be made in place. Update affected specs and operational docs alongside the ADR.

The October 11, 2026 editorial revision reorganized the existing decisions without choosing new approaches. Implementation details moved to [the current specification](../specs.md) or its [historical notes](../specs.md#historical-implementation-notes). Original decision dates are identified as unknown where the records did not supply them.

## Decision log

| Record                                                | Current scope                                                                                   |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| [0001](0001-no-automated-detection-for-october.md)    | No automated detection; status fields now follow 0007/0008.                                     |
| [0002](0002-fits-fetched-on-demand-from-irsa.md)      | Historical IRSA fetch decision, superseded by 0007.                                             |
| [0003](0003-python-pipeline-separate-from-web-app.md) | Historical container/manifest design, superseded by 0007. Python/TypeScript separation remains. |
| [0004](0004-r2-for-pipeline-outputs.md)               | Historical R2 publication contract, superseded by 0007. R2 storage remains.                     |
| [0005](0005-wcs-wave-interpolation-for-wavelength.md) | Historical wavelength lookup, superseded by 0007.                                               |
| [0006](0006-wcs-reprojection-for-alignment.md)        | Historical alignment implementation, superseded by 0007. WCS reprojection remains.              |
| [0007](0007-automated-sky-catalog.md)                 | Retained observation catalog; default product/schedule superseded by 0008.                      |
| [0008](0008-weekly-sky-map.md)                        | Persistent sky map; default weekly display superseded by 0012.                                  |
| [0009](0009-custom-celestial-object-exploration.md)   | Custom object exploration with bundled labels and optional remote lookups.                      |
| [0010](0010-session-bound-pipeline-publication.md)    | Direct database sessions and idle heartbeats for publication locks.                             |
| [0011](0011-automatic-pipeline-catch-up.md)           | Automatic continuation of capped source assessments until the backlog is drained.               |
| [0012](0012-latest-valid-sky-snapshots.md)            | Latest-valid-pixel snapshots and a daily timeline slider.                                       |
