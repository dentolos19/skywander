# Source FITS files fetched on-demand from IRSA, not cached in R2

**Historical Decision**: The pipeline details below were superseded by [ADR 0007](0007-automated-sky-catalog.md) on October 8, 2026. See the [current pipeline documentation](../../pipeline/README.md).

The pipeline fetches raw FITS files from IRSA's HTTP API at pipeline run time and discards them after processing. We chose not to cache the source files in R2 because they are 71MB each and only ever read by the pipeline — not by the viewer. Caching them would add R2 storage cost with no user-facing benefit. The risk is that IRSA downtime or rate-limiting blocks a pipeline run; mitigated by keeping the last good public catalog available when a run fails.
