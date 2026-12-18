# Stage 1: Build Static Observability & Chaos Studio Bundle
FROM node:22-alpine AS web-builder
WORKDIR /build/web
COPY web/package.json web/package-lock.json* ./
RUN npm install --registry=https://registry.npmjs.org
COPY web/ ./
RUN npm run build

# Stage 2: Production FastAPI Multi-Agent DAG Control Plane
FROM python:3.11-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

COPY pyproject.toml README.md ./
COPY aegis_flow/ ./aegis_flow/
COPY benchmarks/ ./benchmarks/
COPY --from=web-builder /build/web/dist ./web/dist

RUN pip install --upgrade pip && \
    pip install . && \
    useradd --create-home --shell /bin/bash aegis && \
    chown -R aegis:aegis /app

USER aegis

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/healthz', timeout=3)" || exit 1

CMD ["uvicorn", "aegis_flow.server:app", "--host", "0.0.0.0", "--port", "8000"]
