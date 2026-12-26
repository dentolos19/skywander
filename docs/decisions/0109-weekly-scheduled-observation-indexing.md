# 0109. Throttle Scheduled Observation Indexing To Weekly Batches

- Status: Superseded in part by [0127](0127-hourly-index-runs-while-behind.md)
- Date: 2026-11-20
- Supersedes: Scheduled cadence in [0082](0082-s3-observation-index.md). Index tables, publication safety, live-first discovery in [0083](0083-live-irsa-with-index-fallback.md), example-target prioritization in [0096](0096-prioritize-example-observation-metadata.md), and bounded container recovery in [0102](0102-bounded-container-recovery.md) remain.

## Context

Under [ADR 0082](0082-s3-observation-index.md), production scheduled a one-minute Cloudflare Worker cron (`* * * * *`) that queried Neon every minute and launched the private `index` Container whenever any release listing or partition was missing, incomplete, or older than one day. While full-archive S3 backfill remains incomplete or partitions cross the one-day threshold, this keeps the `index` container running nearly continuously across back-to-back 10-page / 600-second batches and generates continual Neon and container usage costs.

Since [ADR 0083](0083-live-irsa-with-index-fallback.md), live IRSA queries handle normal availability, counts, region discovery, and position spectra, with the Neon observation index acting as a fallback alongside on-demand FITS reading from public S3. The user requested stopping the continuous `index` container runtime to reduce usage and cost while retaining a low-frequency scheduled fallback maintenance job.

## Decision

Throttle production scheduled indexing to run once weekly on Mondays at 00:00 UTC (12:00 AM UTC) using Cloudflare's `0 0 * * mon` cron expression (Cloudflare Workers cron triggers use Quartz-style `1`–`7` / three-letter abbreviations for weekdays where `1` is Sunday and `2` is Monday, so `mon` avoids `1`-vs-`2` ambiguity). Keep each scheduled batch capped at ten S3 listing pages and a 600-second subprocess timeout so a weekly run remains bounded in time and cost.

Raise the refresh staleness window for release listings and completed partitions in both the Worker cron gate and `observation_index.py` from one day to six days. This aligns scheduled refreshes with the seven-day completeness threshold in `spherex_index_status()` without requiring a database schema migration, while preventing completed partitions from being re-scanned unnecessarily on every weekly run.

If the `index` container starts successfully but the `POST /index` kickoff fails, immediately stop the container on a best-effort basis before clearing the `index-watch` claim so a failed start attempt does not leave the container idling for its two-minute inactivity timeout. Keep the `just index` CLI unchanged for explicit local or operator-driven backfill.

### Alternatives Considered

- **Disable scheduled indexing completely and rely only on `just index`**: Eliminates all scheduled container and Neon cron usage, but leaves production index fallback freshness and incremental backfill solely dependent on manual CLI runs.
- **Run scheduled indexing in GitHub Actions instead of Cloudflare Containers**: Moves container compute off Cloudflare, but adds CI minute consumption, extra workflow secret management, and split operational monitoring when a weekly single-batch Cloudflare Container run already fits the cost constraint.
- **Run daily (`0 3 * * *`) or every 6–12 hours**: Still runs 7 to 28 times per week during incomplete backfill and daily re-scans finished partitions at the one-day mark.
- **Remove the Neon observation index fallback and rely solely on live IRSA**: Eliminates index maintenance entirely, but removes the outage fallback established in [ADR 0083](0083-live-irsa-with-index-fallback.md).

## Consequences

Scheduled container runs and cron-driven Neon wakeups drop from 1,440 triggers per day to one bounded run per week (at most ~600 seconds of container time per week), eliminating continuous `index` container runtime. Automated full-archive backfill advances more slowly (at most 10 S3 pages, up to 2,500 listed objects, per week) unless operators run explicit `just index` batches. Completed partitions remain refresh-eligible on the weekly cadence before reaching the seven-day staleness boundary in `spherex_index_status()`.

No database migration, scientific version bump, or container image rebuild is required by the schedule change itself, though deploying the updated Worker (`cloudflare.config.ts` and `src/lib/atlas/worker.ts`) and container (`src-worker/observation_index.py`) is required for production to stop using the previously deployed one-minute cron.

### Status Notes

Implemented locally on November 20, 2026; deployment pending.

### References

- [Observation Metadata Index Specification](../../src/backend/README.md#observation-metadata-index).
- [Index Operations](../../src/backend/README.md#observation-metadata-index).
- [Cron Configuration](../../cloudflare.config.ts).
- [Container Supervisor](../../src/lib/atlas/worker.ts).
- [Observation Indexer](../../src/backend/observation_index.py).
- [Cloudflare Workers Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/).
