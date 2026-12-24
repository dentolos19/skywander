# 0061. Use Native Worker Previews

- Status: Superseded by 0094
- Date: 2026-11-13
- Superseded by: Preview lifecycle and routing by [0094](0094-production-only-deployments.md), November 15, 2026. The original decision below is retained as history.
- Supersedes: Separate Cloudflare Workers and per-branch domain attachment in [0059](0059-isolated-branch-deployments.md). Neon branching and data isolation remain accepted. Preview secret-file transport in [0060](0060-allowlist-deployment-secrets.md) is replaced by encrypted Preview upload bindings; its five-setting allowlist remains.
- Amendment: URL naming and the preview-only parent hostname are superseded by [0062](0062-stable-branch-preview-hostnames.md). Native Preview isolation and secret handling remain accepted.
- Amendment: workers.dev fallback availability is superseded by [0073](0073-custom-domains-only.md).

## Context

The user requested native Worker Previews under the existing Worker instead of separately named Workers. Cloudflare automatically isolates standard Container applications and local Durable Object namespaces for each Preview. Tekong uses standard Containers, not the unsupported Durable Object-managed scheduling variant. The installed `cf` supports native Preview builds but does not expose `--secrets-file` for Preview deployment.

## Decision

Keep one Worker identity, `tekong`, and use `cf previews deploy` for branch deployments. Keep the existing deterministic branch ID, Neon child branch, database role, and branch-scoped private bucket settings. The initial rollout used `tekong-preview-<id>.dennise.dev` URLs and `dennise.dev` as a preview-only parent domain; current naming follows [0062](0062-stable-branch-preview-hostnames.md). Configure the accepted preview-only parent domain and retain `tekong.dennise.me` for production.

Use native Preview build intent to select the five encrypted secret upload bindings and a local Durable Object class binding without `script_name`. This prevents the Preview from calling production's Container namespace. Keep production's normal secret declarations and private temporary secrets file. The existing CLI requires a configuration escape hatch for these Preview upload bindings; keep that workaround confined to deployment configuration.

### Alternatives Considered

- Separate Workers retain the existing upload path but duplicate Worker identities and conflict with the user's requested workflow.
- Switching CLI/configuration systems solely for Preview secrets would enlarge the change while `cf` already supports the required Preview and Container lifecycle.
- Sharing production secrets or the production Durable Object binding would violate the existing isolation requirement.

## Consequences

The pinned `cf` TanStack Start adapter does not advertise explicit build-mode support. Build and native Preview commands must omit `--mode`; Vite defaults to production mode while Preview intent remains separate. Prebuilt production uploads still specify `--mode production`.

Cloudflare owns each Preview's Container application and Durable Object namespace lifecycle. Neon remains external and still requires separate cleanup. Deleting a Preview does not delete its Neon branch. Cloudflare can also evict old Previews at provider limits.

The parent Worker must have the preview-domain configuration applied once before custom Preview URLs activate; branch Preview deployment does not publish production triggers. Worker Previews can still supply a `workers.dev` URL while domain setup is pending. Preview builds contain secret upload values in ignored server Build Output, so run with owner-only file creation permissions and do not publish those files as artifacts. They are encrypted secret bindings on Cloudflare, not client variables. Provisioning API keys remain excluded.

### Status Notes

Accepted. Production and the native `feature/region-explorer` Preview deployed successfully on November 13, 2026. See the [rollout record](../guides/deployment.md).

### References

- [Preview Specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#deployment-and-generation-workflows), [Setup](../guides/development.md), [Configuration](../../cloudflare.config.ts), and [Justfile](../../Justfile).
- [Cloudflare Worker Previews](https://developers.cloudflare.com/workers/previews/), [Resource Isolation](https://developers.cloudflare.com/workers/previews/resources/), and [Custom Domains](https://developers.cloudflare.com/workers/previews/custom-domains/).
- [Cloudflare CLI Preview Deployment](https://developers.cloudflare.com/cf/projects/#deploy-a-preview).
