# 0120. Rebrand Space Tekong to Skywander

- Status: Accepted
- Date: 2026-12-23

## Context

The app was built as Space Tekong for the NASA International Space Apps Challenge 2026. On December 23, 2026 the user chose to rename it to Skywander everywhere, including the repository, domain, and code, and to move its focus from SPHEREx to sky observation and exploration. Team Tekong keeps the credit for the challenge work, with the old name mentioned, and the old domain redirects for a while.

Cloudflare cannot rename a D1 database, an R2 bucket, or a Worker, and production refuses to replace them ([0118](0118-alchemy-audit-fixes.md)).

## Decision

- **Name**: The repository is `dentolos19/skywander`, and every resource name derives from `workerName = "skywander"`. The app is served at `skywander.dennise.me`.
- **Focus**: The README, product document, page description, and About dialog lead with exploring the sky. SPHEREx Analysis stays as a feature.
- **Credit**: README, About, and the [team profile](../references/team.md) credit Team Tekong and name Space Tekong.
- **Move**: Skywander deploys as a new stack beside the old one, with its own state store. The data is copied, and the old app keeps serving until the domain moves. Request, snapshot, and product IDs are unchanged, so shared links keep working.
- **Location**: The database and bucket are pinned to Asia-Pacific, where the old ones were, instead of following the machine that deploys first. Changing the location later means replacing them.
- **Redirect**: `tekong.dennise.me` is listed under `domain.redirects` in [`alchemy.run.ts`](../../alchemy.run.ts), which answers with a 301 to the same path and query. Remove `formerDomain` there to retire the old domain.

### Alternatives Considered

- **Keeping the old resource names.** It avoids the copy, but the old name would stay in every dashboard, log, and command.
- **Renaming the ID seed.** `revision_id` in [`atlas.py`](../../src/backend/atlas.py) hashes `tekong-atlas` into every source, snapshot, and candidate ID. Changing it needs a new processing version, and saved regions would then reject refreshes and new analysis. Nobody sees the seed, so it stays.
- **Editing old decisions.** They describe resources that had those names at the time, so they stay as written.

## Consequences

- The old Worker, container, database, bucket, and `tekong-state` store were deleted on December 23, 2026, after the copy was checked. There is no rollback to the old stack.
- Browsers show the first-visit invitation once more, because its marker is stored per domain and its key changed.

### References

- [Deployment](../guides/deployment.md).
