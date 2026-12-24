# 0096. Prioritize Example Observation Metadata

- Status: Accepted
- Date: 2026-11-15
- Extends: [0084](0084-explicit-observation-source-bootstrap.md).

## Context

The empty production catalog blocked three suggested targets while live IRSA was unavailable and the sequential S3 scan had not reached their planning periods. Optional operator seeding does not make the normal first-visit workflow reliable after a reset.

## Decision

Start each private metadata-maintenance batch by checking the bundled public example source hints and their six detector siblings. Fetch only missing metadata in unfinished partitions, verifying NASA object identity, ETag, header geometry, and time through the existing bounded header reader. Publish through the existing incomplete bootstrap scan; completed partitions remain governed by full refresh. Retain normal enumeration and live-first discovery. Include the neighboring R Draconis comparison epoch as another verified hint.

### Alternatives Considered

Waiting for the complete archive preserves scan order but keeps advertised targets unavailable during outages. Bundled image products would defeat on-demand processing. A public maintenance endpoint would introduce unnecessary mutation and abuse paths.

## Consequences

The examples become discoverable early without preparing images or asserting complete coverage or target detections. Initialization performs at most 72 bounded source-header reads for the current hints. Full scans confirm or retire seeded records as before. Fields outside these examples can still be unavailable during simultaneous live-service and incomplete-index failures.

See [the specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#production-reliability-corrections) and [index operations](../../src/backend/README.md#observation-metadata-index).

### Status Notes

Deployed to production on November 15, 2026.
