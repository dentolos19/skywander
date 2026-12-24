<img alt="Skywander" src="banner.png">

---

Skywander is a public Sky Viewer for exploring the night sky. Search for stars, galaxies, nebulae, and constellations, identify what you find, and see how a patch of sky changes over time with NASA SPHEREx observations, all without an account.

The sky map runs on Aladin Lite. For a closer look, visitors request a bounded SPHEREx region, and a Python backend in Cloudflare Containers fetches the exposures on demand, aligns them into cumulative daily snapshots, and publishes them for comparison, brightness measurement, and motion-candidate review.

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
- [Cloudflare Workers](https://developers.cloudflare.com/workers/) and [Containers](https://developers.cloudflare.com/containers/) for hosting and the processing worker, deployed with [Alchemy](https://alchemy.run).
- [Astropy](https://www.astropy.org) and [NumPy](https://numpy.org) in the Python backend for FITS processing, reprojection, and photometry.
- [Bun](https://bun.sh) and [uv](https://docs.astral.sh/uv) for dependencies, checks, and tests.

## Getting Started

### Prerequisites

- [Bun](https://bun.sh) 1.5 or newer
- [uv](https://docs.astral.sh/uv) with Python 3.13
- [Docker](https://docs.docker.com/get-docker/) for the local backend container
- [Just](https://just.systems)

### Setup

1. Install dependencies.

   ```sh
   just setup
   ```

2. Start the app and open `http://localhost:3000`. D1, R2, and the backend container all run on this machine.

   ```sh
   just start
   ```

## Documentation

- [Agent Instructions](AGENTS.md)
- [Product Specifications](PRODUCT.md)
- [Design System](DESIGN.md)
- [Documentation Guidelines](docs/README.md)
- [Local Development](docs/guides/development.md)
- [Deployment](docs/guides/deployment.md)
- [Security Checks](docs/guides/security-checks.md)
- [Backend Operations](docs/guides/backend-operations.md)

## Credits

Skywander was first built as **Space Tekong** by [Team Tekong](https://www.spaceappschallenge.org/2026/find-a-team/tekong/) in Singapore for the NASA International Space Apps Challenge 2026, answering the challenge [Planet X and SPHEREx](docs/references/challenge.md). Thank you to everyone on the [team](docs/references/team.md) and all [contributors](https://github.com/dentolos19/skywander/graphs/contributors) for the work it is built on.

## License

Licensed under the [MIT License](LICENSE).
