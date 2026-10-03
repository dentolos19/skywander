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
    pip install -r pipeline/requirements.txt

# Full pipeline run: fetch → validate → render → manifest.json
pipeline:
    python pipeline/run.py

# Inspect seed pair only (no render, no manifest)
pipeline-inspect:
    python pipeline/scripts/inspect_fits.py

# Render previews only (requires cached FITS files)
pipeline-render:
    python pipeline/scripts/render_preview.py
