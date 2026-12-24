FROM ghcr.io/astral-sh/uv:0.13.15-python3.13-trixie-slim

ENV UV_NO_DEV=1 \
    PYTHONUNBUFFERED=1
WORKDIR /app

COPY pyproject.toml uv.lock .python-version ./
RUN uv sync --locked
COPY src/backend/ ./src/backend/

# The worker runs unprivileged and writes only to .tmp; the code and the environment stay owned by root.
RUN useradd -u 5678 --create-home app && mkdir .tmp && chown app .tmp
USER app

EXPOSE 8080
CMD ["/app/.venv/bin/python", "src/backend/worker.py", "--serve"]
