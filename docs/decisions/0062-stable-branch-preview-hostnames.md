# 0062. Use Stable Branch Subdomains For Previews

- Status: Superseded by 0094
- Date: 2026-11-13
- Superseded by: Preview lifecycle and routing by [0094](0094-production-only-deployments.md), November 15, 2026. The original decision below is retained as history.
- Supersedes: The Preview names and parent-domain layout in [0061](0061-native-worker-previews.md). Native Worker Previews, isolation, and Neon branch reuse remain accepted.

## Context

The user requested readable branch URLs nested beneath the repository hostname, such as `feature-region-explorer.tekong.dennise.dev`. Each branch should have one Preview that receives its latest commits. The existing hashed identity also names persistent Neon database and storage branches, so changing it would create new data branches.

## Decision

Use the normalized branch name as the native Preview name and `<repo-name>.dennise.dev` as its preview-only parent domain. For this repository the parent is `tekong.dennise.dev`. Normalize names to lowercase DNS labels, replacing punctuation runs with hyphens and trimming edge hyphens. Fail on invalid or oversized labels and on collisions with another repository branch rather than silently overwriting its Preview.

Every deployment updates that same named Preview. Keep branch concurrency cancellation and reject stale reruns whose commit no longer matches the branch head. The stable URL serves the latest successful deployment; Cloudflare's retained deployment versions are history within the Preview, not additional branch environments.

Preserve the existing hashed Neon ID separately from the public Preview name. Reuse the branch's database and private bucket without resets. See the [specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#deployment-and-generation-workflows) for deployment inputs and safeguards.

### Alternatives Considered

- Retaining hashed public names preserves existing URLs but does not meet the requested readable layout.
- A flat `<repo-name>-<branch-name>.dennise.dev` hostname was considered before the user chose nested subdomains.
- Changing the Neon identity to the readable name would create separate database/storage branches and interrupt data continuity.

## Consequences

The parent Worker must apply `tekong.dennise.dev` as a preview-only domain before the new URLs become usable. Cloudflare provisions wildcard DNS and a certificate; certificate issuance may take time, and coverage must include `*.tekong.dennise.dev`. Further nesting may require additional certificate configuration.

The first deployment under a new Preview name creates new Cloudflare Container and Durable Object resources while reusing Neon data. Retire the former hashed-name Preview only after the replacement is deployed. Keep its Neon branch because the replacement uses it. This change does not automatically delete existing Previews or Cloudflare's deployment history.

### Status Notes

Accepted. The nested parent domain and native `zuhair` Preview deployed successfully on November 13, 2026. See the [rollout record](../guides/deployment.md).

### References

- [Preview Setup](../guides/development.md), [Workflow](../../.github/workflows/deploy.yml), and [Configuration](../../cloudflare.config.ts).
- [Cloudflare Custom Domains](https://developers.cloudflare.com/workers/previews/custom-domains/) and [Preview Lifecycle](https://developers.cloudflare.com/workers/previews/#limits).
