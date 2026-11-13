FROM ghcr.io/astral-sh/uv:0.13.7-python3.13-trixie-slim

ENV UV_NO_DEV=1 \
    PYTHONUNBUFFERED=1
WORKDIR /app

COPY pyproject.toml uv.lock .python-version ./
RUN uv sync --locked
COPY src-worker/ ./src-worker/

EXPOSE 8080
CMD ["uv", "run", "--locked", "python", "src-worker/worker.py", "--serve"]
