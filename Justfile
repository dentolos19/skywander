set dotenv-load
set dotenv-filename := dotenv_file
set dotenv-override

environment := ""
dotenv_file := if environment == "" { ".env" } else { ".env." + environment }
mode := if environment == "preview" { "preview" } else { "production" }

setup mode="": install
    just environment={{ quote(environment) }} compose
    just environment={{ quote(environment) }} migrate
    if [ "{{ mode }}" != "prerun" ]; then just environment={{ quote(environment) }} decompose; fi

install:
    bun install --frozen-lockfile
    uv sync --frozen

start: compose
    bun run dev && wait
    just environment={{ quote(environment) }} decompose

compose:
    if [ "${CI:-false}" != "true" ]; then docker compose up --detach --wait; fi

decompose:
    if [ "${CI:-false}" != "true" ]; then docker compose down; fi

build:
    bun run build

check:
    bun lint --fix && bun fmt && bun check --no-script
    uv run ruff check --fix && uv run ruff format && uv run ty check

test: compose
    bun test tests/*.test.ts
    just environment={{ quote(environment) }} decompose

migrate: compose
    bun run db:migrate
    just environment={{ quote(environment) }} decompose

deploy: install
    #!/usr/bin/env bash
    set -euo pipefail
    umask 077
    secrets=(
        AWS_ACCESS_KEY_ID
        AWS_ENDPOINT_URL_S3
        AWS_REGION
        AWS_SECRET_ACCESS_KEY
        DATABASE_URL
    )
    test -f {{ quote(dotenv_file) }}
    for secret in "${secrets[@]}"; do if [[ -z "${!secret:-}" ]] || ! grep -qE "^[[:space:]]*(export[[:space:]]+)?${secret}[[:space:]]*=" {{ quote(dotenv_file) }}; then echo "Missing secret value: $secret" >&2; exit 1; fi; done
    if [[ {{ quote(mode) }} == preview ]]; then
        if [[ ! "${CF_PREVIEW_NAME:-}" =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]]; then echo "Set a valid CF_PREVIEW_NAME before deploying a preview" >&2; exit 1; fi
        CI=true just environment={{ quote(environment) }} migrate
        bun x --no-install cf previews deploy "$CF_PREVIEW_NAME"
        exit
    fi
    just environment={{ quote(environment) }} build
    CI=true just environment={{ quote(environment) }} migrate
    mkdir -p .tmp
    secrets_file=$(mktemp .tmp/worker-secrets.XXXXXX)
    trap 'rm -f "$secrets_file"' EXIT
    python3 -c 'import json, os, sys; print("\n".join(f"{key}={json.dumps(os.environ[key])}" for key in sys.argv[1:]))' "${secrets[@]}" > "$secrets_file"
    bun run deploy --prebuilt --mode {{ quote(mode) }} --secrets-file "$secrets_file"

worker: compose
    uv run --locked python src-worker/worker.py

worker-once: compose
    uv run --locked python src-worker/worker.py --once

# Synchronize metadata only. No images are prepared by these commands.
index pages="10": compose
    uv run --locked python src-worker/observation_index.py --pages {{ quote(pages) }}

index-watch: compose
    uv run --locked python src-worker/observation_index.py --loop
