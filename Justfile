set dotenv-load

setup: install

install:
    bun install --frozen-lockfile

start:
    bun run dev

build:
    bun run build

deploy: install build
    bun wrangler deploy

check:
    bun run check
