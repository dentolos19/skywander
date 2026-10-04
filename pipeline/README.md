# Space Tekong — Data Pipeline

Fetches SPHEREx observations from IRSA, validates them, aligns the frames, renders preview images, and publishes a manifest JSON that the viewer reads.

## Quick start

Requires uv and Python 3.13 or newer. Dependencies are declared in the root `pyproject.toml`.

The pipeline and standalone inspector use the operating system's certificate trust store through `truststore` for HTTPS downloads. Certificate verification remains enabled.

```sh
# 1. Install Python dependencies (once)
just pipeline-setup

# 2. Start local storage (Docker must be running)
just start

# 3. Run the full pipeline
just pipeline
```

This produces aligned preview images and `pipeline/data/manifest.json`, then uploads everything to the local S3Mock bucket.

## What the pipeline does

```
IRSA FITS cutouts
  → quality & wavelength validation
  → WCS reprojection onto a common sky grid
  → preview PNG rendering (shared brightness scale)
  → S3 upload (previews + manifest)
  → manifest.json (the data contract for the viewer)
```

**Step by step:**

1. **Fetch** — downloads ~5.7 MB spatial cutouts from IRSA's IBE cutout service (not full 68 MB files). Both extensions (IMAGE, FLAGS, WCS-WAVE, etc.) are preserved.
2. **Validate** — rejects frames with >10% quality-bad pixels or target position outside frame coverage.
3. **Wavelength check** — reads the WCS-WAVE 9×9 control-point table, bilinear-interpolates to the target sky position, and warns if the two frames differ by more than 0.005 µm.
4. **Align** — reprojects both frames onto a common TAN WCS grid at 6.2 arcsec/px using `reproject_interp`. Measures residual registration offset via phase cross-correlation.
5. **Render** — produces `preview_2025.png`, `preview_2026.png`, and `preview_comparison.png` using a shared brightness scale (arcsinh stretch) so the two frames are directly comparable.
6. **Publish** — uploads PNGs and `manifest.json` to S3 (local S3Mock or Cloudflare R2 in prod). Preview URLs in the manifest point to the uploaded files.

## Output: manifest.json

This is the sole data contract between the pipeline and the viewer. Schema is mirrored in `src/lib/manifest.ts`.

```json
{
  "version": "1",
  "region": { "name": "North Ecliptic Pole", "ra": 270.0, "dec": 66.5607 },
  "frames": [
    {
      "id": "spherex-2025-ra270.0-dec66.5607",
      "obs_date": "2025-08-15T12:22:39.946",
      "wavelength_um": 0.91,
      "bandwidth_um": 0.0236,
      "release_version": "2025",
      "preview_url": "http://127.0.0.1:9090/main/spherex/spherex-2025-.../preview.png",
      "source_url": "https://irsa.ipac.caltech.edu/...",
      "quality_flags": ["quality_bad_pct=7.1%"],
      "ra_range": [269.38, 270.61],
      "dec_range": [66.32, 66.8]
    },
    { "...": "same shape for 2026 frame" }
  ],
  "comparison": {
    "status": "no_visible_motion",
    "warnings": ["8-month gap between frames", "..."],
    "candidates": [],
    "wcs_overlap_ok": true,
    "suitable": true,
    "registration_offset_arcsec": 0.0,
    "rejection_reason": null
  }
}
```

**Key fields for the viewer:**

- `frames[n].preview_url` — fetch this to display the image
- `frames[n].obs_date` — real observation timestamp from the FITS header
- `frames[n].wavelength_um` — actual wavelength at the target position (not just a band label)
- `frames[n].quality_flags` — human-readable warnings to show in the evidence panel
- `comparison.status` — `"no_visible_motion"` | `"valid"` | `"invalid"`
- `comparison.candidates` — list of `{ra, dec, evidence}` for highlighted changes (empty for now)
- `comparison.registration_offset_arcsec` — how well the frames align; 0.0 means sub-pixel

**Manifest location in S3:**

```
spherex/catalog/manifest.json          ← catalog pointer (viewer fetches this)
spherex/<frame-id>/preview.png         ← per-frame preview image
```

## App Viewer Integration

The TanStack app serves the catalog and sky images through its own origin. The browser does not access S3 directly and does not need `VITE_MANIFEST_URL` or storage credentials.

| App Endpoint                 | Behavior                                                                                                                         |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `/api/sky/manifest`          | Reads and validates `spherex/catalog/manifest.json`, sorts observations by date, and replaces preview URLs with app-local paths. |
| `/api/sky/frames/<frame-id>` | Checks that the frame belongs to the catalog, then streams its PNG from S3.                                                      |

The home route loads the catalog through a TanStack server function, using the same server-side reader as the API. The viewer keeps the original full-screen canvas, centered crosshair, top-left menu, and top-right grid and reset controls. It preloads both images. An observation-details toggle sits to the left of the grid button, and zoom buttons sit at the bottom right; drag, scroll, and keyboard navigation operate directly on the canvas. A compact bottom timeline also provides date switching and blink controls. The grid divides the image into cells; it is not a celestial coordinate grid. The comparison status is not a motion-detection result.

Run locally:

```sh
just compose
just pipeline
bun run dev
```

Open `http://localhost:3000`. The app reads the existing `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `AWS_REGION` values from `.env` on the server. Keep storage and the app running; the Python process exits after publishing.

For production, configure those values as Worker variables and secrets to access the pipeline's R2 bucket through its S3 API. The bucket name is `main`. The bucket can remain private. CORS and a public bucket domain are not required for this viewer. `AWS_PUBLIC_BASE_URL` is optional for other consumers of the raw catalog; the app replaces its preview URLs.

Per-frame previews contain only aligned sky pixels, with north up and east left. Both use the same brightness stretch and pixel grid, so the browser can switch them without reprojection. The `image` field records the aligned output width, height, TAN projection, `crpix`, `crval`, `cdelt`, and FITS `lower` origin. PNG row order is flipped during export to display north up. Re-run `just pipeline` after upgrading to regenerate any older annotated previews. The combined comparison image remains an annotated local diagnostic and is not uploaded.

If either frame upload fails, the pipeline does not replace the catalog. Existing frame keys are reused, so preview responses require cache revalidation rather than immutable caching.

## Production deployment

The GitHub Actions deployment uses the `Production` environment. Store `AWS_ACCESS_KEY_ID`, `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, `AWS_SECRET_ACCESS_KEY`, and `DATABASE_URL` as GitHub environment secrets. The deployment uploads all five settings as Cloudflare Worker secrets. The bucket name is `main`.

Push to `main` or run the Cloudflare Deployment workflow manually to deploy. Enable `Run Sky Pipeline` when starting the workflow manually to run the pipeline after deployment. This option defaults to off; pushes to `main` only deploy the Worker. The pipeline job uses Python 3.13 and publishes its outputs to production storage. Publishing failures fail the job. The recipe validates the settings and uploads the secrets before deploying the Worker. Existing repository secrets `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` authenticate deployment. Publish the pipeline outputs to the production bucket before using the viewer.

To deploy locally using your ignored production environment file:

```bash
just --dotenv-path .env.production deploy
```

## Environment variables

Defaults match Dennise's local `docker-compose` setup. Override for production:

| Variable                | Default                 | Description                                    |
| ----------------------- | ----------------------- | ---------------------------------------------- |
| `AWS_ENDPOINT_URL_S3`   | `http://127.0.0.1:9090` | S3Mock locally; Cloudflare R2 endpoint in prod |
| `AWS_ACCESS_KEY_ID`     | `tekong`                | R2 access key in prod                          |
| `AWS_SECRET_ACCESS_KEY` | `tekong`                | R2 secret in prod                              |
| `AWS_REGION`            | `us-east-1`             | Required by boto3; R2 ignores it               |

## Current limitations

**Two hardcoded frames.** The pipeline currently processes exactly one fixed pair: RA 270°, Dec +66.5607° observed on 2025-08-15 and 2026-04-15. The source URLs are constants in `pipeline/scripts/inspect_fits.py` (`SEED_PAIRS`).

**No automated discovery.** There is no sky-area search yet. Frames are selected manually and hardcoded.

**No ZODI subtraction.** The zodiacal light background differs between frames (different processing versions: l2b-v20 vs l2b-v24). This causes a uniform brightness offset in the comparison image. It does not affect alignment or wavelength — only the visual comparison.

**BLOOM/SNOWBALL/HALO flags missing from 2025 frame.** The 2025 frame uses pipeline version <6.5.3, which pre-dates these artifact flags. The 2026 frame is correctly flagged.

## Scaling plan (October 25)

The Oct 25 milestone replaces the hardcoded pair with a **bounded sky-area search** via IRSA SIA:

```
IRSA SIA query (bounded RA/Dec box, SPHEREx collection, time range)
  → group observations by overlapping sky coverage + distinct times
  → filter by wavelength compatibility at the same sky position
  → run the existing validate → align → render → publish pipeline per pair
  → update catalog pointer only after all artifacts pass
```

Each SIA query covers a small sky tile (~0.5° × 0.5°). The pipeline cycles through a predefined list of tiles per run, staying within the $20/month Cloudflare Container budget. A failed run leaves the previous catalog intact.

The code change is: `SEED_PAIRS` (currently a hardcoded dict) becomes the output of a `discover_pairs(ra, dec, size_deg)` function that queries SIA and returns candidate frame URLs. Everything downstream stays the same.

## Cost breakdown

> **Note:** numbers marked TBD must be measured from the first real Cloudflare Container run (Oct 25 milestone). Until then these are estimates only.

| Item                        | Unit cost               | Per run estimate | Notes                                              |
| --------------------------- | ----------------------- | ---------------- | -------------------------------------------------- |
| Cloudflare Container CPU    | $0.000025 / vCPU-second | TBD              | Measure with `time just pipeline` inside Container |
| Cloudflare Container memory | $0.0000025 / GB-second  | TBD              | Pipeline peaks ~500 MB (numpy + reproject)         |
| R2 storage                  | $0.015 / GB / month     | ~$0.0001         | ~5 MB per run (2 PNGs + manifest)                  |
| R2 write operations         | $4.50 / million         | ~$0.00001        | 3 puts per run                                     |
| IRSA cutout fetch           | Free                    | $0               | IRSA is a public archive                           |

**Local benchmark (Oct 4 run, not in Container):**

| Step                               | Wall time                   |
| ---------------------------------- | --------------------------- |
| Fetch 2 cutouts (5.7 MB each)      | ~18 s (network)             |
| Validate + wavelength check        | <1 s                        |
| WCS alignment (reproject_interp)   | ~1 s                        |
| Render 3 PNGs                      | <1 s                        |
| S3 upload                          | TBD (Docker not tested yet) |
| **Total CPU time (excl. network)** | **~3 s**                    |

At $0.000025/vCPU-second, 3 CPU-seconds = **$0.000075 per run** in Container compute — essentially free per run. The $20 cap is a guard against accidentally running hundreds of tiles in one go, not a concern for the October prototype with one fixed region.

Fill in the TBD values after the first Container run and update this table.

## ADRs

Design decisions are recorded in `docs/adr/`:

| ADR  | Decision                                                  |
| ---- | --------------------------------------------------------- |
| 0001 | No automated moving-object detection for October          |
| 0002 | FITS fetched on demand from IRSA; not stored in git       |
| 0003 | Python pipeline separate from TypeScript web app          |
| 0004 | Cloudflare R2 for pipeline outputs; boto3 for S3 upload   |
| 0005 | WCS-WAVE bilinear interpolation for wavelength extraction |
| 0006 | WCS reprojection (reproject_interp) for frame alignment   |
