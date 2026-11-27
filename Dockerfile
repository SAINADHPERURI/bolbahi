# Bolbahi backend image (Python 3.11, minimal).
FROM python:3.11-slim

# Keep Python lean and unbuffered for clean logs.
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

# Install dependencies first so Docker can cache this layer.
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy the application code.
COPY app ./app

# The SQLite file lives here; docker-compose mounts a named volume over /data.
ENV BOLBAHI_DB=/data/bolbahi.db
RUN mkdir -p /data

EXPOSE 3000

# Single command that serves the app on port 3000.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "3000"]