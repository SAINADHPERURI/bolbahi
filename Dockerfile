# syntax=docker/dockerfile:1

# ---------- Stage 1: build deps (kept small, cached) ----------
FROM python:3.11-slim AS base
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /app

# Install dependencies first so Docker can cache this layer.
COPY requirements.txt .
RUN pip install -r requirements.txt

# ---------- Stage 2: runtime ----------
FROM base AS runtime
# Non-root user for production.
RUN useradd --create-home --uid 10001 appuser \
    && mkdir -p /data && chown -R appuser:appuser /data /app
COPY app ./app

# SQLite lives on a persistent volume/disk mounted at /data.
ENV BOLBAHI_DB=/data/bolbahi.db
EXPOSE 3000

# Container-native health check hits the app's /health endpoint.
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
    CMD python -c "import urllib.request,os,sys; \
port=os.environ.get('PORT','3000'); \
sys.exit(0 if urllib.request.urlopen(f'http://127.0.0.1:{port}/health').status==200 else 1)"

USER appuser
# JSON + exec so ${PORT:-3000} expands (Render/Railway/Fly set $PORT) and
# signals reach uvicorn for clean shutdowns.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-3000}"]