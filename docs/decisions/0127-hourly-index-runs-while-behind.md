# 0127. Run the Index Hourly While It Is Behind

- Status: Accepted
- Date: 2026-12-26
- Supersedes: The weekly schedule and ten-page limit in [0109](0109-weekly-scheduled-observation-indexing.md). Its six-day refresh window stands.

## Context

The index stopped growing after December 14, 2026, for two reasons:

- **A lookup that read everything**: Each batch first checks which example sources are indexed. After the move to D1, SQLite answered that by reading all 1.65 million observations. On December 21 it took 5 seconds, and D1 then failed every request for about a second, so the batch ended without indexing a page or recording an error.
- **A schedule that could not keep up**: The archive adds about 86 pages a week, and a weekly batch read ten. An index counts as complete only when every partition was checked within seven days, which would have taken 6,600 pages a week.

While the index is incomplete, a position without matches returns an error instead of "no images" whenever IRSA cannot be reached.

## Decision

- **Lookup**: Fix the join order so that D1 looks up each key.
- **Schedule**: Run hourly. The Worker already starts the container only when something is unread or older than six days, so a run costs one small query once the index is up to date. A batch starts new pages for eight minutes instead of stopping after ten.
- **Refresh**: Compare a finished partition with the S3 listing, and scan it again only if a file was added, removed, or changed. On December 26, all 153 finished partitions still matched in file count and size.
- **Failures**: A partition with an error goes after all other work, so it cannot use up every batch.

### Alternatives Considered

- **One long weekly run.** It costs the same, but one failure loses the whole week, as on December 21.
- **Judging completeness only for the requested dates.** It hides most of the gap, but the archive also reprocesses old dates, so an old scan still could not prove that nothing is there.

## Consequences

- The backlog of about 126,000 files needs roughly four to five hours of container time over one or two days. After that, expect one to two hours a week.
- The index is briefly incomplete each week while new planning periods are read.
