<img alt="Skywander" src="docs/banner.png">

[![Website: skywander.dennise.me](https://img.shields.io/badge/Website-skywander.dennise.me-4c7dff?style=flat-square)](https://skywander.dennise.me)

---

Skywander is a sky viewer for exploring stars, galaxies, nebulae, and constellations, and for seeing how a patch of sky changes over time with NASA SPHEREx observations. It needs no account.

<img alt="The Orion Nebula in Skywander" src="docs/demo.png">

## Features

- **Explore**: Search the sky, identify objects, and toggle labels.
- **Observations**: Request SPHEREx images of any region.
- **Date Comparison**: Compare dates by color, blink, or fade.
- **Brightness**: Measure how bright a position is over time.
- **Motion Candidates**: Find sources that may be moving.
- **Shareable Views**: Send a link that opens the same view.

## Development

You need:

- [Bun](https://bun.sh) 1.5 or newer
- [uv](https://docs.astral.sh/uv) with Python 3.13
- [Docker](https://www.docker.com)
- [Just](https://just.systems)

```sh
just setup
just start
```

Then open http://localhost:3000. Everything runs on your machine, without secrets.

## Documentation

- [Local Development](docs/guides/development.md)
- [Deployment](docs/guides/deployment.md)
- [Security Checks](docs/guides/security-checks.md)
- [Backend Operations](docs/guides/backend-operations.md)
- [Agent Instructions](AGENTS.md)

## Credits

Skywander was first built as **Space Tekong** by [Team Tekong](https://www.spaceappschallenge.org/2026/find-a-team/tekong/) for the NASA International Space Apps Challenge 2026. Thank you to everyone on the [team](docs/references/team.md) and all [contributors](https://github.com/dentolos19/skywander/graphs/contributors).

## License

Licensed under the [MIT License](LICENSE).
