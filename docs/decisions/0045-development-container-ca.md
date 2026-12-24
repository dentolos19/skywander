# 0045. Forward an Optional Development CA at Startup

- Status: Accepted
- Date: 2026-11-09
- Supersedes: Manual certificate copying into local containers described during [0038](0038-cloudflare-region-worker.md) implementation.

## Context

The local network uses a gateway CA trusted by the host but absent from a fresh Docker image. Copying its public certificate into one running container enabled a real SPHEREx request, but that change disappeared when the container idled or restarted. Future development requests must work after a cold start without a manual injection race.

## Decision

In development mode only, the Cloudflare configuration may read the public PEM chain at ignored `.tmp/gateway-local-ca.crt` and supply an optional `ATLAS_DEV_CA_PEM` text binding. The Worker forwards it only when the trusted Vite development flag is enabled. At startup, Python combines that PEM with its system bundle and any Cloudflare-provided runtime CA, retaining certificate verification for HTTPS and S3 clients.

Production configuration neither reads the local file nor declares the development binding. The file remains outside the Docker build context and repository. A missing file preserves normal system/provider trust behavior. The existing Cloudflare runtime certificate path remains supported for hosted containers.

### Alternatives Considered

Manual copying loses trust on idle shutdown and can race discovery. Baking a machine-specific CA into the image would carry development trust into deployment. Disabling certificate verification would remove the authenticated source connection rather than supply the intended trust chain.

## Consequences

Developers behind a trusted gateway can supply its public CA chain once for subsequent cold development starts. Certificate selection stays a trusted local configuration action; no request can provide a CA, host, command, or storage endpoint. The host trust store is not modified, and no private key belongs in the PEM file. This does not establish production deployment or hosted trust readiness.

On November 9, 2026, a fresh local container received the development CA automatically and made certificate-verified HTTPS HEAD requests to IRSA and NASA S3, both returning 200. No manual container trust change was needed. This does not establish hosted behavior.

### Status Notes

Implemented locally; production keeps its existing runtime trust setup.

### References

- [Cloudflare Programmatic Configuration](https://developers.cloudflare.com/cf/projects/cloudflare-config/).
- [Cloudflare Container Local Development](https://developers.cloudflare.com/containers/guides/local-dev/).
- [Worker Configuration](../../src/backend/README.md#on-demand-worker).
