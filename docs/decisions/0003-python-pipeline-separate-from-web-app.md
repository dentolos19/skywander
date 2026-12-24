# 0003. Separate Python processing from the TypeScript web app

- Status: Superseded in part by 0007
- Date: 2026-10-11

## Context

Scientific FITS processing needs the Python astronomy stack and enough memory for calibration, reprojection, and rendering. The existing TypeScript app serves interactive requests on Cloudflare Workers. Their workloads and runtime requirements differ.

## Decision

Run scientific processing independently of the web app and publish prepared products through a defined data contract. The original design chose a full Python container environment and a manifest contract because the existing Worker runtime was unsuitable for that processing stack and workload.

The separation lets the viewer serve completed products without running Python during a visitor request. It also keeps processing failures outside the interactive request path.

### Alternatives Considered

Putting scientific processing in the web runtime would couple visitor requests to the astronomy dependencies, memory requirements, and processing duration. The original decision rejected that deployment constraint. ADR 0007 later retained the separation while moving execution to GitHub Actions and the catalog to Postgres.

## Consequences

The two runtimes must agree on data meaning, validation, and asset identity. Published products need stable references so catalog updates do not silently change a saved comparison. Independent execution also requires separate processing and serving operations.

### Status Notes

Historical container and manifest contract superseded by [ADR 0007](0007-automated-sky-catalog.md) on 2026-10-08. The Python/TypeScript separation remains. Date note: Original decision date not recorded; documentation revised 2026-10-11.

### References

- [System and operations](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#system-and-operations).
- [Historical source and publication behavior](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#historical-source-and-publication-behavior).
