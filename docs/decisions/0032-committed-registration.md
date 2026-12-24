# 0032. Register moving frames against committed coverage

- Status: Accepted
- Date: 2026-11-03
- Supersedes: Acceptance-before-publication registration in [0024](0024-anchor-relative-registration.md).

## Context

A prepared bridge previously extended reference coverage before its JPL lookup and publication could fail. Later publication and rejection decisions could depend on that missing bridge. Replay used a different pixel precedence order.

## Decision

Register and publish each connected frame before adding its shifted pixels to reference coverage. Persist a monotonically increasing registration order in quality metadata and reconstruct in that order. Cache the reconstructed reference as FITS with a SHA-256 sidecar and a fingerprint of its ordered committed rows. Discard or rebuild incompatible checkpoints. Bump moving registration fingerprints to version 3; keep previous rows and links.

### Alternatives Considered

Retaining provisional bridges requires durable dependency tracking and deferred decisions. Sequential publication keeps the committed reference authoritative with less state.

## Consequences

New reference identities require moving-frame reprocessing. JPL predictions remain mandatory before publication. Failed bridges leave dependent frames deferred. The local checkpoint is disposable, shares the bounded cache, and cannot replace database publication evidence.

### Status Notes

Implemented locally; rollout pending.

### References

- Historical moving-frame processing and replay were retired by [0044](0044-retire-preprocessing-paths.md); see the [historical specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#resumable-atlas-processing).
