# Cloudflare R2 stores pipeline outputs; IRSA remains the source of raw data

**Historical Decision**: The pipeline details below were superseded by [ADR 0007](0007-automated-sky-catalog.md) on October 8, 2026. See the [current pipeline documentation](../../pipeline/README.md).

Processed previews (PNG) and manifests (JSON) are stored in Cloudflare R2. Raw FITS files from IRSA are fetched on demand and never persisted. We chose R2 because the web app already runs on Cloudflare Workers and R2 is zero-egress within the same account, keeping bandwidth cost near zero. The $20 monthly cap covers R2 storage plus Cloudflare Container CPU for the processing runs. An alternative was to use AWS S3, but that would add cross-provider egress charges every time the viewer loads a preview.

## Implementation

The pipeline uploads via `boto3` against the S3-compatible API (R2 in prod, adobe/s3mock in local dev). No extra dependency beyond boto3 — no Cloudflare-specific SDK needed since R2 exposes a standard S3 endpoint.

Key layout in the bucket:

```
spherex/<frame-id>/preview.png     — per-frame preview image (immutable by frame-id)
spherex/catalog/manifest.json      — current public catalog pointer (mutable)
```

Environment variables (defaults match local docker-compose):

```
AWS_ENDPOINT_URL_S3            http://127.0.0.1:9090   # swap to R2 endpoint in prod
AWS_ACCESS_KEY_ID      tekong
AWS_SECRET_ACCESS_KEY  tekong
AWS_REGION             us-east-1
```

Upload happens in `pipeline/scripts/publish.py`, called from `run.py` after previews render. If S3 is unreachable (e.g. Docker not running), the pipeline falls back to `file://` paths and logs a warning — the manifest is still written locally so the run is not lost.

```python
# publish_run returns real S3 URLs that are written into manifest preview_url fields
published = publish_run(preview_paths, out_path, frame_ids)
```

## Consequences

- Preview and manifest URLs use R2's public bucket domain. The pipeline must write immutable paths (see ADR-0003) so URLs remain stable across catalog updates.
- A processing run that fails after uploading some artifacts but before updating the catalog pointer leaves orphaned objects in R2. The pipeline must treat catalog pointer updates as the commit step: upload all artifacts first, verify them, then update the pointer atomically.
- The $20 monthly cap is a hard constraint. Each run must benchmark its R2 write volume and Container CPU usage before enabling automated scheduling.
- Local dev requires `just start` (Docker) to be running before `just pipeline`. The S3 upload step will warn and fall back gracefully if S3Mock is not available.
