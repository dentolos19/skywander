# 0068: Publish Generation-Owned Region Exposure Playback

Status: Accepted. Included in the November 13, 2026 production deployment; the first version-7 request failed during discovery; its cause was not established. See the [rollout record](../deployment.md#integrated-exploration-rollout--november-13-2026).
Date: 2026-11-13
Preparation amendment, 2026-11-15: [0079](0079-baseline-spanning-exposure-previews.md) replaces sequential preview preparation with a bounded baseline-spanning pass under scientific version 9. Original rationale below remains historical.
Supersedes: The candidate-only access limitation of [0058](0058-candidate-exposure-cutouts.md). Candidate investigation and its registration corrections remain separate.

## Context

The challenge calls for a video-like series of images of a requested sky patch. Daily latest-valid composites can preserve old pixels and show changing coverage, while candidate-only investigation excludes regions with no detected moving track or only two exposures. Both imported feature branches must fit the current Sky Viewer and private region storage.

## Decision and Rationale

Prepare a bounded region exposure sprite before optional detection/association, using the existing full-band frame preparation and optional subprocess. Publish its metadata in the existing candidate-run summary JSON and its PNG in the owning region/version namespace. This reuses the worker's deadline, transfer budgets, checkpointing, and fenced generation transaction without another queue, table, or synchronous FITS API.

Provide metadata and image endpoints scoped to the exact committed request generation, with snapshot-based selection for historical links. Keep keys private. Offer playback independently of candidates, with shared WCS, a single brightness stretch, exact UTC labels, transparent invalid pixels, sampling and wavelength warnings. Keep cumulative snapshot comparison distinct.

Advance new processing identities to version 7; historical version-5/6 generations remain readable without backfilling or pretending evidence exists. Existing imported candidate migrations must precede the new API/worker rollout, and older workers must drain before new admissions.

## Alternatives Considered

- Add only a play button to cumulative snapshots: useful for navigation, but it does not provide independent exposures or remove retained older pixels.
- Require a detected candidate: reuses the old investigation UI but prevents public review of variable stars, slow sources, or two-frame regions.
- Process raw FITS on each public GET: adds unbounded browsing work and duplicates the worker boundary.
- Add a dedicated exposure table or queue: unnecessary because each sprite already belongs to one immutable generation and the existing summary stores optional evidence.

## Consequences

Sprites are limited to 12 exposures and 640 pixels per frame. The existing narrow-band discovery inventory and nonempty imagery gate remain, so this is not a promise of data for every target or all 102 bands. WCS alignment and full-band imagery support visual investigation, not calibrated photometry. Optional failure leaves imagery usable and explicitly marks playback unavailable. Sampling and scientific differences must remain visible to users. See the [rollout record](../deployment.md#integrated-exploration-rollout--november-13-2026) for observed production status.

## References

- [Specification](../specs.md#region-exposure-playback).
- [Operations](../../src-worker/README.md#integrated-candidate-and-exposure-work).
- [Generation Timelines](0051-generation-scoped-timelines.md).
- [Region Storage](0063-region-storage-prefixes.md).
