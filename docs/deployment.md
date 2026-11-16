# Production Cutover — November 10–11, 2026

## Production-Only Cleanup And Reset — November 15, 2026

At 20:19–20:22 Singapore time, all eleven production application tables in Neon project `cold-cloud-98100371`, branch `production` (`br-dawn-smoke-azdsk9ux`), database `main`, were truncated. Schema, migration history, and app credentials were retained. All 408 visible objects in private bucket `main` were removed (103 product objects and 305 regional objects). The reset boundary contained zero application rows and zero visible bucket objects. Metadata maintenance was temporarily unscheduled and the production Container cap set to zero; every listed instance was inactive. The normal deployment restores the five-instance cap and cron, so public observation metadata can subsequently return. Region imagery still requires an explicit request.

Removed all five native Cloudflare previews, their orphaned Container applications and 31 unused preview registry image tags, all five Neon `preview/` branches and branch-scoped data, preview Durable Object namespaces, and the `tekong.dennise.dev` parent domain. Only the production `tekong.dennise.me` domain and `tekong-worker` application remain for Tekong. Removed the GitHub Preview environment, its 35 deployment records, the repository `NEON_API_KEY` secret, and the four Neon provisioning variables. Production secrets were retained. Local Compose database and S3Mock volumes were recreated and migrations reapplied.

The cleanup source is governed by [ADR 0094](adr/0094-production-only-deployments.md) and [ADR 0095](adr/0095-retire-historical-data-adapters.md). The cleanup revision `fa5af3a` deployed successfully at 20:26 Singapore time in [run 43713693060](https://github.com/dentolos19/tekong/actions/runs/43713693060), including the existing Analysis UI work in `b3d6a83`. Production restored the five-instance cap and one-minute metadata schedule; its region directory was empty after deployment. The preceding revision was `92b9ea2`, deployed in [run 43711753626](https://github.com/dentolos19/tekong/actions/runs/43711753626). The records below describe earlier states and do not imply retained preview services or retained pre-reset data.

The on-demand release at commit `104f97038f2e38679e2a15046a27b41d3ab69e1b` was deployed by [GitHub Actions run 42849719668](https://github.com/dentolos19/tekong/actions/runs/42849719668). Cloudflare Worker version `d826bf81-1a98-4542-9f12-2a6cd6a08b5f` was deployed at 15:59:04 UTC on November 10, 2026. The run completed successfully.

Deployment occurred at 23:59 on November 10 in Asia/Singapore; data cleanup and the first completed request followed on November 11.

## Database And Storage

On production Neon branch `br-dawn-smoke-azdsk9ux`, the migration ledger includes `20261109102048_on_demand_regions`, `20261109120257_canceled_region_jobs`, and `20261110154457_retire_preprocessing_tables`. The first two added the on-demand schema; the last removed seven preprocessing-only tables. The five active tables remain: `atlas_regions`, `atlas_region_requests`, `atlas_region_generations`, `atlas_sources`, and `atlas_snapshots`.

Before cutover, production had no on-demand region tables. After the new release, cleanup removed 9,237 legacy source rows and 266 legacy snapshot rows from seven inventoried obsolete namespaces, guarded against references from on-demand generations. The legacy `atlas` bucket's 20,070 objects, totaling 170,217,658,592 bytes, and 153 obsolete `sky/` objects in `main`, totaling 636,978,219 bytes, were removed. The `atlas` bucket was deleted; the remaining `main` bucket is private. This records live listings and removal receipts, not physical deletion from provider history or backups.

A private `main` object was written, read, and removed to check the existing storage credential. Before future bucket cleanup or migration, preserve objects referenced by committed on-demand generations and verify any copies at unchanged keys.

## Deployment Configuration

GitHub's `Production` environment has the five database and storage secrets used by the app: `DATABASE_URL`, `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, and `AWS_SECRET_ACCESS_KEY`. They were synchronized from the verified production configuration at 15:48:23 UTC on November 10. Its branch policy restricts deployment to `main`. Cloudflare account and API credentials remain separate repository secrets. No unused GitHub secret names were identified.

The GitHub Actions image-generation workflow remains retired. A push to `main` runs the application deployment, whose `just deploy` recipe applies migrations before uploading the Worker. A failure after migration does not roll back the database. Drain older worker versions before admitting requests under a different scientific processing version; mixed-version queue routing is not implemented.

## Published Region And Temporary Branch Cleanup

The production request `f5b415d3-5e0f-40b7-9e76-fda18ae59fc8`, at RA 267.854438°, Dec 65.57842°, width 0.3°, July 20–21, 2026, and 0.910 µm, reached `ready` at 16:06:48 UTC on November 10 (00:06:48 on November 11 in Asia/Singapore). It processed all 16 discovered observations, reading 172,638,942 bytes and uploading 20,357,241 bytes.

Its committed generation is `2bc7674b-c68c-422a-bcd5-17737dde7cd1`, with one published snapshot, `09c09218-d43f-51d4-8df2-bf21e5e33974`. The snapshot cutoff is July 21, 2026 at 19:47:53.689 UTC, and the catalog reports 24.56% valid-pixel coverage. The two-day request therefore produced one available timeline date. This confirms publication in the production catalog, not browser rendering or full-field coverage.

The temporary migration-check branch `cutover-check-20261110` (`br-rapid-night-azjpv3fs`) was deleted on November 11, 2026 in Asia/Singapore. The subsequent project listing contained only the production branch. The private temporary file holding its connection string was also removed.

The Notion Secrets page's Development and Production values already matched the active environment files, so no value changes were needed. No deployment notes were added to Notion.

Five-way concurrent processing, browser image/timeline display, scientific coverage for other regions, and operating cost remain unverified.

## Native Preview Rollout November 13, 2026

The [Production workflow](https://github.com/dentolos19/tekong/actions/runs/43354997302) at commit `f351f5b` and [native Preview workflow](https://github.com/dentolos19/tekong/actions/runs/43355071630) at commit `ccbaaf8` completed successfully on November 13, 2026. Production's previous run failed because `cf` rejected explicit build-mode flags for TanStack Start. Build and native Preview commands now use the default production mode; the prebuilt production upload still specifies `--mode production`.

The previous `feature/region-explorer` run was rejected by Production's environment policy because that branch retained the old workflow. Deployment-only files and their documentation were synchronized to the feature branch, preserving its application code and keeping Production's branch restriction. Its new workflow selects Preview and creates a separate Neon database/storage branch through `neondatabase/create-branch-action@v6`.

The native Preview is served at [https://tekong-preview-feature-region-explorer-5fc31f9dfc.dennise.dev](https://tekong-preview-feature-region-explorer-5fc31f9dfc.dennise.dev) under parent Worker `tekong`. Cloudflare reports a separate Preview Container application and Durable Object namespace, and the successful Production deployment applied the preview-only `dennise.dev` domain configuration. The Preview deploy log includes both that custom-domain URL and a `workers.dev` URL. These are deployment results, not an application-behavior or scientific-processing assessment. Neon branches still require separate cleanup after deleting a Cloudflare Preview.

## Nested Preview Rollout November 13, 2026

[Production run 43366908777](https://github.com/dentolos19/tekong/actions/runs/43366908777), at `95f4dfb`, and [Preview run 43366918021](https://github.com/dentolos19/tekong/actions/runs/43366918021), at `6810b10`, completed successfully on November 13, 2026. The parent Worker now configures `tekong.dennise.dev` for Preview traffic, with the native Preview `zuhair` served at [zuhair.tekong.dennise.dev](https://zuhair.tekong.dennise.dev). See [ADR 0062](adr/0062-stable-branch-preview-hostnames.md).

The preceding `zuhair` run failed during Configure Preview because the GitHub CLI rejects combining `--slurp` with `--jq`. Branch discovery now uses `gh api --paginate --slurp` and flattens its page arrays in JavaScript. Branch-head and normalized-name collision checks still run before Neon provisioning. The branch retains its existing Neon database and private bucket identity. Subsequent commits update the same named Preview; Cloudflare can retain deployment history internally. Former hashed-name Previews require separate retirement.

The rollout published the deployment correction from `main` into remote `zuhair`; it did not publish the other task's unpushed candidate-investigation commits. Successful deployment does not establish those local candidate changes or a scientific processing assessment.

## Legacy Preview Cleanup November 13, 2026

At the user's request, removed these two hashed-name Cloudflare Previews from parent Worker `tekong` on November 13, 2026:

- `tekong-preview-zuhair-cde2197f07` (`295b56802219410ba32080e10456fa2f`).
- `tekong-preview-feature-region-explorer-5fc31f9dfc` (`c0a05d0cb1fd4d229965bc1ef05c5263`).

The native Preview `zuhair` (`a7e047d7de9645c19f2eab22d32a6627`) remains at [zuhair.tekong.dennise.dev](https://zuhair.tekong.dennise.dev), and the production Worker remains intact. No Neon branches or bucket contents were deleted. The retained Neon branches are `preview/zuhair-cde2197f07` (`br-silent-fire-az896ywq`), `preview/feature-region-explorer-5fc31f9dfc` (`br-wispy-heart-az5ejegy`), and `production` (`br-dawn-smoke-azdsk9ux`). Cloudflare returned success for both deletions; the subsequent inventory contained only the native `zuhair` Preview, and Neon's branch IDs were unchanged.

`feature/region-explorer` had no new-name replacement at cleanup time. Its former Preview is retired, while its Neon data remains available. Before redeploying it, incorporate the current deployment workflow and naming configuration from `main`; the branch's older workflow would otherwise recreate a hashed-name Preview. This cleanup did not change that branch or deploy its replacement.

## Production Region Storage Migration — November 13, 2026

A storage-only release based on deployed commit `64f344a`, plus the region-path reader/writer changes, was built in an isolated checkout and deployed directly through the Cloudflare CLI. It excludes the concurrently pending atlas UI changes. Worker version `abe03001-e88f-4296-97af-50035c845213` uses `regions/<region-id>/<version>/` for new work and accepts both catalog layouts. No database schema or scientific processing version changed. See [ADR 0063](adr/0063-region-storage-prefixes.md). All subsequent releases must include the compatible reader; deploying an older reader after this migration would reject the new catalog paths.

Production Neon branch `br-dawn-smoke-azdsk9ux` had no queued or active jobs. The migration copied all 17 objects (20,357,241 bytes), compared source/destination SHA-256 contents, and transactionally updated source keys, fragment keys, snapshot prefixes, and shared tile mappings. Existing metadata, HiPS properties, all-sky PNG, and highest-order tile URLs returned 200 before the original copies were removed. The subsequent bucket listing contained 17 objects exclusively under `regions/18a0128b-913f-4742-85dd-5dd8dc282256/df580db01c93c632c27d329f/`, with no legacy root objects.

The catalog retained one request, one generation, 16 source assessments, and one snapshot, with no legacy source/snapshot paths. The snapshot remains `09c09218-d43f-51d4-8df2-bf21e5e33974`. This records the production migration and direct asset responses, not a new scientific processing run or browser exercise. Existing preview and local bucket contents were not migrated.

A November 13 local review additionally made writers reject missing region IDs and made the migration reject cross-region/version references and snapshot-ID mismatches before committing paths or deleting originals. Those follow-up guards were not redeployed during the review.

## Integrated Exploration Rollout — November 13, 2026

Commit `84e6403` was pushed to `main`, and [production deployment run 43437656216](https://github.com/dentolos19/tekong/actions/runs/43437656216) succeeded. Cloudflare Worker version `a903d8a4-11b3-4a21-8c57-5a168c382409` was active at 100% as of 13:55:10.804 UTC. At approximately 13:58:43 UTC, Container application version 12 with image digest `sha256:f68ac5502579efba7145b5666986d942bb10a9225c61cab9eee84f210a108933` reached 100%, and version 11 reached 0%. All listed instances were inactive before admission resumed. The next running instance used the new image at 13:59:06 UTC.

The production migration ledger recorded `20261109161242_candidate_detection` and `20261112044258_request_candidates` as IDs 11 and 12. Candidate tables were absent before migration, so no candidate rows were removed. Before the new request below, the existing catalog retained one request, one generation, 16 sources, and one snapshot; the bucket retained 17 objects totaling 20,357,241 bytes. A storage-migration dry run identified zero moves.

Admission was held with PostgreSQL advisory lock `620372028` from 13:52 until 13:58:54 UTC while the previous queue drained and the image rolled out. No old jobs remained, and the old Container was inactive. A temporary `NOT VALID` check requiring processing version 7 for queued or active requests was installed before admission reopened. There were no transactions waiting on the gate to cancel. The check was removed at approximately 14:07 UTC. It had prevented stale API requests from adding older-version jobs, while the separate image check prevented older workers from claiming version-7 jobs.

In the production browser, the historical version-5 snapshot rendered with its one-date timeline and View Tools opened; the capture is `.tmp/production-integrated-view.jpg`. Its candidate and exposure endpoints returned HTTP 200, with exposure metadata correctly indicating that a sequence was unavailable. A new version-7 request, `ed034b83-6b96-4582-99dc-805c98a24913`, was submitted for the existing 0.3° field at 0.910 µm for July 20–21, 2026. It failed during discovery at 14:05:40.239255 UTC with empty counts, no inventory, and no published generation. No additional retry was made and no Cloudflare execution logs were inspected for this request.

From the Mac, matching QR3 and QR3-deep SIA observation queries and an exact TAP count query timed out after 20–45 seconds without response bytes, while IRSA homepages and TAP metadata returned HTTP 200. This suggests a problem on the observation-query path, but the cause of the production failure was not established. At 14:07 UTC no jobs were active; the Container had become inactive at 14:06:21 UTC and reported the new image. Fresh version-7 exposure playback and candidate processing remain unverified.

The original request's scientific state, generation, snapshot, and source records remained unchanged; normal quota housekeeping pruned expired attempt history. The bucket still contained the same 17 objects totaling 20,357,241 bytes, with the same keys, sizes, and ETags. Five-worker concurrency, physical-device behavior, operating costs, and scientific coverage for the challenge targets remain unverified.

For another scientific-version cutover, hold the admission advisory lock in a live direct database session, drain older jobs, and use a temporary `NOT VALID` active-version check to reject stale API submissions. Before releasing the lock, cancel any transactions waiting on that session, confirm the target image is at 100%, and ensure no older Container instances are active. Keep the check until old request code has cleared and the new processor has been confirmed.

If the deployment must be rolled back, keep admission gated while restoring both the previous Worker and its compatible Container image. Confirm the previous image has completed its rollout with no active newer instances before reopening version-5 admission, and remove the temporary version-7 check. The new candidate tables are compatible with the previous application and should not be automatically reversed or dropped. If version-7 work has already been admitted, drain it before switching back.

## Custom-Domain-Only Routing — November 14, 2026

The user requested removal of workers.dev domains. Cloudflare's Worker subdomain API was updated for `tekong` with `enabled: false` and `previews_enabled: false`, and a readback returned both values false. This was a routing-only change, without an application upload, migration, or Container deployment. Custom-domain routing was not changed. Repository configuration now sets `workersDev: false` and `previewUrls: false` to retain the policy on future deployments. Historical November 13 deploy logs that list workers.dev URLs describe the earlier routing state. See [ADR 0073](adr/0073-custom-domains-only.md).

## S3 Observation Index Preparation — November 15, 2026

The additive `20261115030947_observation_index` migration was applied to the existing Space Tekong Neon `main` database after an isolated branch check. It adds observation metadata tables, native PostgreSQL indexes, and search/status functions without dropping or modifying committed analysis products. Production now contains an initial 1,000-record DR1/QR3 metadata seed, with `complete:false`; full-archive backfill remains incomplete. The temporary `index-validation-20261115` branch was deleted after explicit user approval.

The application and Container image have not been uploaded, and the new cron has not been activated by this task. At cutover, retain the additive tables, drain incompatible older image/spectrum instances, then deploy the matching version-10 application/worker and engine-7 spectrum together. The configured production cron resumes bounded metadata batches under the same five-instance cap. Native previews and development have no cron and need an explicit indexer invocation. Cached historical generations remain readable; no bucket cleanup is required. See [ADR 0082](adr/0082-s3-observation-index.md) and [index operations](../src-worker/README.md#observation-metadata-index).

## Production Reliability Rollout — November 15, 2026

The reset-state production corrections were deployed directly from an isolated source artifact based on revision `c249c03a2bc34523ffbd375a8f1a9f2e63dadcae`, plus reviewed working changes. No Git commit or push was made. The initial release used detector 2.2.2 while the concurrent candidate study finished; the user then explicitly authorized coordination and inclusion of its finalized detector 3.0.0. The final runtime source matches that handoff while preserving the index, display, subtraction, and independent catalog/cutout deadlines.

The final deployed Worker is `f4980f35-337e-408b-b048-73174cc3dfd0`. Container application `a03092d7-9251-4ac4-95ca-6718a9fdb39c` reached version 25 at 100%, with version 24 at 0%, using image `sha256:7b073bac1490bdc72fd1d938502cf379f0cc8c9473716909919feb33022a0385`. All six listed instances were inactive and assigned the new image before admission reopened. The maximum remained five instances, and the normal one-minute metadata cron was restored. Region processing is version 13, image products version 2, and candidate products/detector version 3.0.0. No additional schema migration was required; the deployment recipe checked the existing migration ledger.

Both transitions held admission advisory lock `620372028` and drained metadata work before holding lock `620372030`. Temporary active-version checks prevented stale submissions while the matching app and image rolled out. The final candidate guard distinguished candidate version 3.0.0 from image-product version 2. Admission reopened only after the image reached 100% and older instances were inactive. Both temporary constraints were removed. At 14:40 UTC, the audit found zero temporary guards, no active region/product jobs, and ten processing admissions in the rolling day. No application rows, attempt histories, or private objects were reset or removed.

Before the final detector upload, fresh version-13 processing completed for these requests. The final upload retained the same region processing implementation and immutable results.

| Target         | Request                                | Sources / Timeline Dates |
| -------------- | -------------------------------------- | ------------------------ |
| Barnard's Star | `d70fe7b7-f8b4-4693-9b70-fc94237f1cd1` | 4 / 2.                   |
| Epsilon Indi B | `20d4d616-b5da-4d8f-b256-b337748179ee` | 15 / 3.                  |
| WISE 0855      | `d8886742-1235-43e8-9efa-8ddb8f30f021` | 4 / 2.                   |
| RW Aurigae     | `72b6308c-5410-4404-be79-9b582ac72b43` | 4 / 2.                   |

All five availability endpoints returned HTTP 200 after the final upload, using the incomplete metadata index. The browser exercised the four fresh timelines and exposure viewers, and the existing version-12 R Draconis request `d7db27bf-7388-43f7-91b8-d8acaad5baad`. Brightness outcomes and local scientific checks are recorded in [development](development.md#production-retest-outcomes--november-15-2026). Gaia/AllWISE rendered with flags and sample-limit notices. Existing candidate evidence remained readable, unavailable cutout inspection was disabled with an explanation, completed cube channels and RGB rendered, and the prior empty difference retained its exclusion guidance. These read checks do not establish fresh candidate or subtraction publication.

The user explicitly retained the ten-attempt rolling-day and three-attempt connection/hour limits and deferred the remaining production jobs. Fresh R Draconis, detector-3 candidate/cutout publication, and difference-2 queue/asset verification remain deferred. Local curated-pair subtraction and small real-image detector experiments are separate evidence, not production or full-sky validation. See [ADRs 0096–0099](adr/README.md), [ADR 0100](adr/0100-uncertainty-aware-motion-candidates.md), and [the detector research](research/motion-candidate-accuracy.md).

Deployment logs, exact runtime source receipts, jobs, API outcomes, screenshots, and a self-contained HTML report are under `.tmp/production-fixes/`. These are temporary local artifacts. Canonical documentation was updated after rollout. A later Git-based deployment must include these working changes to retain the deployed corrections.

## Worker Instance Handover — November 15, 2026

Commit `3c1839afb42609a36cb87abe42ea716f1d0ae932` was deployed by [Cloudflare Deployment run 43731791942](https://github.com/dentolos19/tekong/actions/runs/43731791942), completed at 15:48:36 UTC. This operational follow-up observed an already completed deployment; it did not push, upload another release, or force-stop containers.

At 15:57 UTC, Worker version `64eff79b-ffee-4ea8-98ea-ef9d34f124e8` served 100% of traffic. Container application `a03092d7-9251-4ac4-95ca-6718a9fdb39c` was at version 27 / 100%, with version 26 / 0%, using image `sha256:a7b60187a86103e3d3d29f40134daa7429ec781a73f5a16cb8dd2888ebfbd289`. The application reports `max_instances: 10`. The deployed source routes region/product work to `region-0` through `region-7`, metadata to `index`, and brightness reads to `spectrum`.

All six listed legacy instances were inactive: `atlas-regions`, `atlas-regions-1`, `atlas-regions-2`, `atlas-regions-3`, `atlas-index`, and `atlas-spectrum`. Their states remained inactive across the observation interval; the last legacy index stop was at 15:50:47 UTC. The new `index` instance was running on the matching image. The database had no queued or active region/product jobs, six ready region requests, and three ready products. No admission lock or maintenance pause was needed because there was no scientific work to drain and the old instances had already stopped naturally.

Stopped legacy identities can remain visible in Cloudflare; their presence does not consume running-container capacity or mean old code is receiving new requests. New region slots and `spectrum` are created on demand and need not appear while idle. No application data, indexing checkpoints, cached imagery, quota history, or Durable Object storage was deleted. The one-minute metadata cron was left enabled. No new scientific processing or spectrum request was submitted, consistent with the earlier quota/production-job deferral.

This establishes deployment, queue quiescence, and inactive legacy containers, not direct inspection or deletion of Durable Object alarm storage, eight-way scientific processing, or production fault recovery. Read-only receipts are under `.tmp/worker-transition-*.json` and `.tmp/worker-transition-deploy.log`. See [ADR 0101](adr/0101-eight-region-slots-in-ten-container-pool.md), [ADR 0102](adr/0102-bounded-container-recovery.md), and [ADR 0103](adr/0103-preserve-database-query-outcomes.md).
