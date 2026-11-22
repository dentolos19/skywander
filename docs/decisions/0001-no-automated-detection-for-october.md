# 0001. No automated change detection for the October prototype

- Status: Superseded by 0066
- Date: 2026-10-11

## Context

The October deadline requires a usable comparison tool with honest evidence. The challenge permits comparisons without visible motion. The team has not established the domain expertise and calibration needed to distinguish moving sources from image artifacts automatically.

## Decision

Defer automated change detection and candidate ranking until the comparison infrastructure and detection thresholds have been validated. Let visitors inspect real comparisons and their limitations without presenting a computed discovery claim.

This prioritizes a complete, defensible visualization. A misleading candidate flag would undermine the evidence more than the absence of automated detection.

### Alternatives Considered

A sigma-based change detector could flag flux differences, but the original record identifies insufficient time and expertise to calibrate its threshold responsibly. It was deferred rather than shipped with an unverified threshold.

## Consequences

The prototype cannot automatically find or rank moving-object candidates. A valid visual comparison can still meet its goal. Known-object identification provides catalog reference information and does not change this policy. Detection requires a later decision backed by scientific validation.

### Status Notes

Accepted. Comparison status fields were replaced by [ADR 0007](0007-automated-sky-catalog.md) and [ADR 0008](0008-weekly-sky-map.md); the detection policy was superseded by [ADR 0066](0066-automated-candidate-detection.md) on 2026-11-10. Date note: Original decision date not recorded; documentation revised 2026-10-11.

### References

- [Detection and comparison status contracts](../references/specifications.md#detection-and-comparison-status).
- [Challenge interpretation](../references/challenge.md).
