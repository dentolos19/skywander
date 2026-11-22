# 0029. DSS2 Color Through The MAST Mirror

- Status: Accepted
- Date: 2026-11-03
- Amendment: Direct browser delivery is superseded by [ADR 0072](0072-shared-image-cache.md); the MAST mirror choice remains.

## Context

The viewer's DSS2 Color background failed to load locally because Chrome could not reach the CDS imagery host. The CDS alternate host also timed out, while the MAST mirror responded. The user chose the proposed mirror change.

## Decision

Pass the direct HTTPS MAST DSS2 Color HiPS URL to the existing Aladin Lite viewer. This keeps the same survey while removing CDS host discovery from background loading.

### Alternatives Considered

Keeping the CDS survey identifier preserves automatic discovery but leaves the observed connection failure unresolved. A VPN or another network changes the user's network setup; the reachable official mirror works within the existing viewer configuration.

## Consequences

Reference imagery depends on the MAST mirror's availability, with no automatic fallback added. Survey attribution and SPHEREx layers remain unchanged. This is a local configuration change; production deployment is outside this task.

### References

- [Viewer specification](../references/specifications.md#sky-viewer).
- [Viewer controls](../guides/development.md).
- [Persistent sky map](0008-weekly-sky-map.md).
- [CDS mirror registry](https://alasky.cds.unistra.fr/MocServer/query?ID=CDS%2FP%2FDSS2%2Fcolor&fmt=html&get=record).
