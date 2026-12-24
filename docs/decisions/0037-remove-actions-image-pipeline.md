# 0037. Remove GitHub Actions Image Processing

- Status: Accepted
- Date: 2026-11-09
- Cleanup amendment: [0044](0044-retire-preprocessing-paths.md) subsequently removes the retained fixed-field Python command and legacy product APIs, preserving the shared science code and stored data.
- Supersedes: GitHub image execution in [0007](0007-automated-sky-catalog.md), automatic workflow continuation in [0011](0011-automatic-pipeline-catch-up.md), and generation triggers/dispatch in [0018](0018-event-driven-ingestion.md), [0023](0023-separate-generation-workflow.md), and [0033](0033-independent-generation-workloads.md). Their scientific processing, publication, and data-retention safeguards remain where applicable. Rejects [0036](0036-on-demand-python-jobs.md).

## Context

After reviewing the on-demand proposal, the user requested complete removal of the GitHub Actions-based image pipeline. Replacing its existing push trigger with a dispatch-only image workflow would retain the execution dependency the user wants removed.

## Decision

Delete `generate.yml` and remove GitHub step outputs, job summaries, and workflow catch-up integration from the Python runner. Disable the hosted Atlas Generation workflow to stop future processing while the local deletion awaits publication. Preserve Cloudflare application deployment, scientific processing commands, local summaries, existing database rows, and cached products.

On-demand processing will use a separately hosted Python runtime. The user subsequently chose Cloudflare Containers; [0038](0038-cloudflare-region-worker.md) records that execution choice. No GitHub dispatch credential or image-processing workflow belongs in the new request path.

### Alternatives Considered

A dispatch-only image workflow would still use GitHub Actions and was rejected explicitly. Removing the astronomy processing code or cached observations would discard functionality and data needed by the requested on-demand flow.

## Consequences

Repository pushes and GitHub manual dispatch no longer refresh SPHEREx imagery. Existing cached imagery remains readable. Until the container worker is deployed, operators can invoke the retained local Python command; a replacement's local implementation does not establish production readiness. Historical workflow records are retained as history, not current operating instructions.

### Status Notes

Local workflow and runner integration removed; hosted Atlas Generation workflow disabled on November 9, 2026. Repository changes have not been pushed.

### References

- [On-Demand Plan](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/on-demand-spherex-plan.md).
- [Pipeline Operations](../../src/backend/README.md).
- [Cloudflare Deployment](../../.github/workflows/deploy.yml).
