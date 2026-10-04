set dotenv-load

# ── Web app ──────────────────────────────────────────────────────────────────

setup mode="": install
    just compose
    just migrate
    if [ "{{ mode }}" != "prerun" ]; then just decompose; fi

install:
    bun install --frozen-lockfile

start: compose
    bun run dev && \
    wait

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
