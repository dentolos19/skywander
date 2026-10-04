set dotenv-load

setup mode="": install
    just compose
    just migrate
    if [ "{{ mode }}" != "prerun" ]; then just decompose; fi

install:
    bun install --frozen-lockfile

start: compose
    bun run dev && wait
    just decompose

compose:
    docker compose up --detach --wait

decompose:
    docker compose down

build:
    bun run build

check:
    bun run check

migrate:
    bun run db:migrate

deploy: install build
    #!/usr/bin/env bash
    set -euo pipefail
    names=(
        AWS_ACCESS_KEY_ID
        AWS_ENDPOINT_URL_S3
        AWS_REGION
        AWS_SECRET_ACCESS_KEY
        DATABASE_URL
    )
    for name in "${names[@]}"; do if [[ -z "${!name:-}" ]]; then echo "Missing production setting: $name" >&2; exit 1; fi; done
    bun -e 'process.stdout.write(JSON.stringify(Object.fromEntries(process.argv.slice(1).map((name) => [name, process.env[name]]))))' "${names[@]}" | bun wrangler secret bulk
    bun wrangler deploy

# ── Python pipeline ──────────────────────────────────────────────────────────

# Install Python pipeline dependencies
pipeline-setup:
    uv sync

# Full pipeline run: fetch → validate → render → manifest.json
pipeline:
    uv run python pipeline/run.py

# Inspect seed pair only (no render, no manifest)
pipeline-inspect:
    uv run python pipeline/scripts/inspect_fits.py

# Render previews only (requires cached FITS files)
pipeline-render:
    uv run python pipeline/scripts/render_preview.py
