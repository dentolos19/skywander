<img alt="Space Tekong" src="banner.png">

---

Space Tekong is a public Sky Viewer for exploring known celestial objects and comparing NASA SPHEREx observations of a chosen patch of sky over time, without an account. It is Team Tekong's entry for the NASA International Space Apps Challenge 2026 challenge [Planet X and SPHEREx](docs/references/challenge.md).

Visitors browse the sky on an Aladin Lite map, then request a bounded SPHEREx region. A Python worker in Cloudflare Containers fetches the exposures on demand, aligns them into cumulative daily snapshots, and publishes them for comparison, brightness measurement, and motion-candidate review.

## Features

- **Free Exploration**: Search objects and constellations, identify sources, toggle label layers, and browse a cached object library.
- **On-Demand Regions**: Request SPHEREx imagery for a field up to 1° wide and up to 31 days, with shared queues, quotas, and cached reuse.
- **Date Comparison**: Step through cumulative snapshots and compare dates by color, blink, or fade, down to individual exposures.
- **Brightness**: Measure a position across DR1 and QR3 exposures as a spectrum and time series.
- **Motion Candidates**: Rank possible moving sources with rule outcomes, known-object checks, and exposure cutouts.
- **Spectral Imaging**: Queue DR1 cube cutouts, false-color composites, and calibrated differences between exposures.
- **Shareable Views**: Restore the mode, region, snapshot, camera, and overlays from the URL, with optional guided walkthroughs.

## Tech Stack

- [TanStack Start](https://tanstack.com/start/latest) with [React](https://react.dev) for the server-rendered viewer and API routes.
- [Effect](https://effect.website) for typed services, errors, and schema validation.
- [Aladin Lite](https://aladin.cds.unistra.fr/AladinLite/) for the interactive sky map.
- [shadcn/ui](https://ui.shadcn.com) on [Base UI](https://base-ui.com) and [Tailwind CSS](https://tailwindcss.com) for the interface.
- [Drizzle ORM](https://orm.drizzle.team) with [Cloudflare D1](https://developers.cloudflare.com/d1/) for requests, catalogs, and job state, and [R2](https://developers.cloudflare.com/r2/) for processed imagery.
- [Cloudflare Workers](https://developers.cloudflare.com/workers/) and [Containers](https://developers.cloudflare.com/containers/) for hosting and the processing worker, deployed with [Alchemy](https://alchemy.run) and secrets from [Infisical](https://infisical.com).
- [Astropy](https://www.astropy.org) and [NumPy](https://numpy.org) in the Python worker for FITS processing, reprojection, and photometry.
- [Bun](https://bun.sh) and [uv](https://docs.astral.sh/uv) for dependencies, checks, and tests.

## Getting Started

### Prerequisites

- [Bun](https://bun.sh) 1.5 or newer
- [uv](https://docs.astral.sh/uv) with Python 3.13
- [Docker](https://docs.docker.com/get-docker/) for the local processing container
- [Just](https://just.systems)

### Setup

1. Install dependencies.

   ```sh
   just setup
   ```

2. Connect Alchemy to the `tekong` project in Infisical. Without Infisical access, ask the owner for the secrets and put them into `.env`.

   ```sh
   bunx alchemy profile edit --add Infisical
   ```

3. Start the app and open `http://localhost:3000`. D1, R2, and the processing container all run on this machine.

   ```sh
   just start
   ```

## Documentation

- [Local Development](docs/guides/development.md)
- [Deployment](docs/guides/deployment.md)
- [Security Checks](docs/guides/security-checks.md)
- [Worker Operations](src-worker/README.md)

## License

Licensed under the [MIT License](LICENSE).
