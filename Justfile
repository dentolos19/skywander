set dotenv-load
ci := if env("CI", "false") == "true" { "true" } else { "false" }

setup mode="": install
    just compose
    just migrate
    if [ "{{ mode }}" != "prerun" ]; then just decompose; fi

install:
    bun install --frozen-lockfile
    uv sync --frozen

start: compose
    bun run dev && wait
    just decompose

compose:
    if [ "{{ ci }}" != "true" ]; then docker compose up --detach --wait; fi

decompose:
    if [ "{{ ci }}" != "true" ]; then docker compose down; fi

build:
    bun run build

check:
    bun run check
    uv run ruff check --fix && uv run ruff format && uv run ty check

test: compose
    bun run test
    uv run python -m unittest discover -s tests -v

migrate: compose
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

generate *args: compose
    uv run python scripts/run.py {{ args }}
    just decompose
