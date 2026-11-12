set dotenv-load
set dotenv-filename := dotenv_file
set dotenv-override

environment := ""
dotenv_file := if environment == "" { ".env" } else { ".env." + environment }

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

deploy: install build
    #!/usr/bin/env bash
    set -euo pipefail
    secrets=(
        AWS_ACCESS_KEY_ID
        AWS_ENDPOINT_URL_S3
        AWS_REGION
        AWS_SECRET_ACCESS_KEY
        DATABASE_URL
    )
    test -f {{ quote(dotenv_file) }}
    for secret in "${secrets[@]}"; do if [[ -z "${!secret:-}" ]] || ! grep -qE "^[[:space:]]*(export[[:space:]]+)?${secret}[[:space:]]*=" {{ quote(dotenv_file) }}; then echo "Missing secret value: $secret" >&2; exit 1; fi; done
    if grep -qE '^[[:space:]]*(export[[:space:]]+)?CLOUDFLARE_(ACCOUNT_ID|API_TOKEN)[[:space:]]*=' {{ quote(dotenv_file) }}; then echo "Keep Cloudflare credentials outside the secrets file" >&2; exit 1; fi
    CI=true just environment={{ quote(environment) }} migrate
    bun run deploy --prebuilt --secrets-file {{ quote(dotenv_file) }}

worker: compose
    uv run --locked python src-worker/worker.py

worker-once: compose
    uv run --locked python src-worker/worker.py --once
