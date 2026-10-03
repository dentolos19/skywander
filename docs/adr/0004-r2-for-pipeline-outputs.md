# Cloudflare R2 stores pipeline outputs; IRSA remains the source of raw data

Processed previews (PNG) and manifests (JSON) are stored in Cloudflare R2. Raw FITS files from IRSA are fetched on demand and never persisted. We chose R2 because the web app already runs on Cloudflare Workers and R2 is zero-egress within the same account, keeping bandwidth cost near zero. The $20 monthly cap covers R2 storage plus Cloudflare Container CPU for the processing runs. An alternative was to use AWS S3, but that would add cross-provider egress charges every time the viewer loads a preview.

## Consequences

- Preview and manifest URLs use R2's public bucket domain. The pipeline must write immutable paths (see ADR-0003) so URLs remain stable across catalog updates.
- A processing run that fails after uploading some artifacts but before updating the catalog pointer leaves orphaned objects in R2. The pipeline must treat catalog pointer updates as the commit step: upload all artifacts first, verify them, then update the pointer atomically.
- The $20 monthly cap is a hard constraint. Each run must benchmark its R2 write volume and Container CPU usage before enabling automated scheduling.
