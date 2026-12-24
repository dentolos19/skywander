# 0073. Serve Tekong Only On Custom Domains

- Status: Superseded in part by 0111
- Date: 2026-11-14
- Supersedes: Availability of workers.dev fallback URLs described in [ADR 0061](0061-native-worker-previews.md). Native Previews and custom-domain naming remain.

## Context

The user requested removal of workers.dev domains. The Worker configuration enabled both the default workers.dev endpoint and version preview URLs, alongside the chosen production and branch custom domains.

## Decision

Disable `workersDev` and `previewUrls` in the shared deployment configuration. Disable the corresponding live Worker routing settings without publishing new application code. Retain `tekong.dennise.me` for production and `<branch-name>.tekong.dennise.dev` for native Previews.

### Alternatives Considered

Changing only the dashboard would let a later deployment re-enable the endpoints. Changing only repository configuration would leave the existing public endpoints active until a deployment. Both the live routing settings and configuration should express the requested policy.

## Consequences

workers.dev URLs are no longer a fallback while a custom domain or certificate is being provisioned. Workers, native Previews, Container resources, and application data are retained. Branches must carry this configuration policy to avoid re-enabling workers.dev URLs on later deployment.

### Status Notes

Live Worker routing settings updated on November 14, 2026; repository configuration remains local.

### References

- [Deployment Configuration](../../cloudflare.config.ts).
- [Deployment Specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#deployment-and-generation-workflows).
- [Cloudflare workers.dev Routing](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/).
- [Cloudflare Version URLs](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/).
