# Python pipeline lives in /pipeline, independent of the TypeScript web app

**Historical Decision**: The pipeline details below were superseded by [ADR 0007](0007-automated-sky-catalog.md) on October 8, 2026. See the [current pipeline documentation](../../pipeline/README.md).

The data pipeline (FITS processing, image rendering, manifest generation) lives under `/pipeline/`, with dependencies managed by the root `pyproject.toml` and uv, and is deployed as a Cloudflare Container. It shares no code with the TypeScript web app in `src/`. The only contract between them is the manifest JSON schema, mirrored as Python dataclasses in `pipeline/manifest.py` and TypeScript types in `src/lib/manifest.ts`. We chose this separation because Workers have insufficient memory for scientific FITS processing and cannot run Python, while Containers can — so the split is a hard deployment constraint, not a style choice.

## Consequences

Because the pipeline and the web app share no runtime, the manifest JSON is the sole integration surface. This places a hard constraint on how the pipeline must populate each manifest field.

**`preview_url` immutability convention.** The `preview_url` field in every `FrameEntry` must be a stable, content-addressed R2 path of the form:

```
{r2_base}/{frame_id}/preview.png
```

where `frame_id` is the unique, permanent identifier for that observation frame. This embeds the frame identity directly in the URL, so the URL cannot change for the same frame across catalog updates, re-runs of the pipeline, or future manifest regenerations. The web app treats `preview_url` as an opaque, immutable pointer; it will cache and prefetch these URLs with no expectation that they will ever redirect or be replaced. Any pipeline change that produces a different URL for the same logical frame breaks this contract and constitutes a breaking change to the manifest schema.
