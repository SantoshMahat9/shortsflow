# ShortsFlow in one container: the website (built here) is served by the backend on $PORT.
# Used by render.yaml at the repository root; also works with plain `docker build` / `docker run`.

# --- website
FROM node:22-slim AS website
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# --- backend + website
FROM python:3.11-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1
# FFmpeg renders the clips; DejaVu is the caption font; libglib is needed by OpenCV.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/backend
COPY backend/requirements.txt ./
RUN pip install -r requirements.txt
COPY backend/ ./
# app/main.py serves the website from ../frontend/dist
COPY --from=website /web/dist /app/frontend/dist

EXPOSE 10000
# Render sets PORT (default 10000). --proxy-headers: HTTPS and the visitor's address come from Render's proxy.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-10000} --proxy-headers --forwarded-allow-ips='*'"]
