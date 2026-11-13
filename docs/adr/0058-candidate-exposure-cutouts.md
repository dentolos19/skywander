# 0058: Generation-Owned Candidate Exposure Cutouts

Status: Accepted. Included in the November 13, 2026 production deployment; the first version-7 request failed during discovery; its cause was not established. See the [rollout record](../deployment.md#integrated-exploration-rollout--november-13-2026).
Date: 2026-11-12
Supersedes: The exclusion of optional private image uploads in [0057](0057-isolated-candidate-work.md). Its isolation, deadlines, budgets, and publication fencing remain.

## Context

Candidate trajectories over cumulative snapshots do not let visitors inspect the individual exposures behind a motion hypothesis. The user requested aligned, dated cutouts and blink playback, with wavelength and missing-coverage labels. Full-band detector frames are disposable and can contain wavelengths absent from the displayed narrow-band snapshot. Fetching raw FITS or running scientific processing in the public image API would add unbounded work to browsing.

## Decision

Produce bounded cutout sequences during the existing optional detector subprocess, after required imagery assets exist. Store each sequence as a single private transparent PNG strip with metadata in the candidate's existing evidence JSON. Scope reads to the exact committed request generation and candidate/run ownership. Keep the underlying private key out of public metadata.

Use one fixed sky grid, measured registration corrections, and one shared brightness stretch across the sequence. Include exposures without a detection and preserve quality/coverage holes. Label exact dates, spectral differences, sampling, and uncovered positions. Playback starts paused and runs locally after loading the strip.

This connects candidate interpretation to actual observations without another queue, database table, dependency, or processing service. Existing candidate generations remain readable without cutouts.

## Alternatives Considered

- Render from raw FITS on each image GET: Rejected because browsing would trigger expensive reads/processing and require another runtime boundary.
- Publish full detection frames: Rejected because these are larger than the bounded candidate review regions and are not needed for the requested flow.
- Upload a separate image per exposure: Rejected because a single strip loads the sequence once and keeps blink playback independent of network timing.

## Consequences

- Optional evidence now consumes remaining output allowance after imagery uploads. Analysis and each completed asset are atomically checkpointed so a stalled upload preserves completed candidates and evidence; failures leave unavailable evidence rather than failing imagery. The existing subprocess deadline still bounds the total work.
- At most 200 candidates receive evidence, with at most 12 exposures and a 640-pixel square per frame. Longer spans are explicitly sampled; unsupported wider tracks remain unavailable.
- Central-wavelength labels cover the usable exposure/request overlap, not a claim that every pixel has one wavelength. Brightness differences do not prove motion.
- Existing JSON storage needs no migration. New evidence is generated on a new region generation; opening a historical generation does not launch work.
- These display cutouts support human investigation, not science-grade photometry or a discovery claim.

## References

- [Specification](../specs.md#candidate-exposure-investigation), [viewer usage](../development.md#inspecting-and-blinking-exposures), and [worker operations](../../src-worker/README.md#candidate-exposure-cutouts).
- [Renderer](../../src-worker/candidate_cutouts.py), [viewer](../../src/components/atlas-candidate-investigation.tsx), and [generation-scoped API](../../src/lib/atlas/candidates.server.ts).
