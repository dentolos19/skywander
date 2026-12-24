# 0038. Process Region Requests in Cloudflare Containers

- Status: Accepted
- Date: 2026-11-09
- Amendment: [0046](0046-bounded-worker-pool.md) replaces the singleton concurrency limit with a bounded five-slot worker pool; the remaining execution and storage boundaries continue.
- Budget amendment: [0047](0047-region-work-budgets.md) increases per-request work budgets and permits explicit recovery of limited requests; publication and quota boundaries continue.
- Supervision amendment: [0049](0049-active-worker-supervision.md) replaces the fixed watch horizon with continued supervision while healthy work remains.
- Supersedes: The execution proposal rejected in [0036](0036-on-demand-python-jobs.md). Extends [0035](0035-on-demand-spherex-regions.md) and follows [0037](0037-remove-actions-image-pipeline.md).

## Context

SPHEREx calibration, FITS sections, and reprojection require the existing Python astronomy libraries. The public application runs on Cloudflare Workers, and the user accepts multi-minute background jobs. After rejecting GitHub Actions image processing, the user selected Cloudflare Containers as the production runtime.

## Decision

Use one private Python container controlled by a Durable Object. The application validates and commits bounded region requests in Postgres before waking the container. Durable Postgres rows hold queue state, frozen inventories, leases, counts, and immutable completed generations; container-local storage is disposable. Reuse the existing private Neon S3-compatible `atlas` bucket for source cutouts and processed products.

The container exposes only internal health and wake endpoints. A singleton supervisor keeps it alive while work is outstanding, resumes expired leases after interruption, and lets it sleep when drained. Public routes expose request status and published assets, not arbitrary container commands or URLs. Atomic quotas and job budgets constrain public processing. Generation membership and lease-fenced commits prevent incomplete or stale workers from publishing visible imagery.

### Alternatives Considered

Running Python inside the existing HTTP Worker would replace the scientific runtime and exceed its intended resource/lifetime model. A separate AWS service would add another execution platform after the user chose Cloudflare. An always-running container would retain idle compute cost; starting only when durable work exists fits on-demand use.

## Consequences

Deployment now includes a container image, Durable Object binding, and compatible database migrations. Cold starts can take time. Process crashes and ephemeral disk loss must resume from durable database and object storage evidence. Region limits must fit the selected container's memory and disk, and production cost/availability remain rollout concerns. Existing immutable URLs and cached generations survive container restarts.

### Status Notes

Implemented locally with the hosting selected by the user; production deployment pending.

### References

- [Implementation Plan](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/on-demand-spherex-plan.md).
- [Region Request Specifications](../references/specifications.md#on-demand-spherex-regions).
- [Cloudflare Container Lifecycle](https://developers.cloudflare.com/containers/concepts/architecture/).
- [Cloudflare Container Class](https://developers.cloudflare.com/containers/reference/container-class/).
