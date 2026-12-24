# 0094. Deploy Only Production

- Status: Superseded in part by 0107 and 0111
- Date: 2026-11-15
- Supersedes: Preview provisioning and routing in [0059](0059-isolated-branch-deployments.md), [0061](0061-native-worker-previews.md), and [0062](0062-stable-branch-preview-hostnames.md). The production secret allowlist in [0060](0060-allowlist-deployment-secrets.md) and disabled workers.dev routing in [0073](0073-custom-domains-only.md) remain.

## Context

The user requested complete removal of deployment previews and their Cloudflare and Neon resources. The repository deployed every branch and retained branch databases, buckets, native previews, and a preview parent domain.

## Decision

Deploy only `main` through the existing Production workflow and application identity. Remove branch provisioning, preview secrets, native preview configuration, and the preview parent domain. Reject preview intent and nonproduction deploy environments so retired commands cannot silently publish production. Delete this project's hosted previews and Neon preview branches, including their branch-scoped data.

### Alternatives Considered

Disabling automatic previews alone leaves running services, retained data, and manual preview paths. Keeping previews for selected branches does not satisfy complete removal. Local development supplies the remaining development workflow without hosted branch services.

## Consequences

Branch pushes no longer publish an application. Shared preview URLs stop working and their data is removed. Production and local development retain the existing five-setting secret allowlist and container boundary. Historical ADRs and rollout records remain as dated history.

### Status Notes

Accepted; manual dispatch restriction superseded by [0107](0107-manual-deploys-from-any-branch.md). Rollout is recorded in the deployment log.

### References

- [Deployment Specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#deployment-and-generation-workflows).
- [Workflow](../../.github/workflows/deploy.yml).
- [Configuration](../../cloudflare.config.ts).
