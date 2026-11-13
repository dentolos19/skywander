# Production Cutover — November 10–11, 2026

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
