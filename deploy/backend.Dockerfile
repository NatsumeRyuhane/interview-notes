FROM python:3.14-slim-bookworm
COPY --from=ghcr.io/astral-sh/uv:0.12.14 /uv /usr/local/bin/uv
WORKDIR /srv
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev --no-cache && useradd --create-home interview \
    && install -d -o interview -g interview /srv/data/runtime
COPY backend/app/ app/
USER interview
EXPOSE 8000
CMD ["/srv/.venv/bin/uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
