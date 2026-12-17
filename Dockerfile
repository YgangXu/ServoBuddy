# One process: the existing Python server and the built React workbench.
# Local `python -m servobuddy.web_server` does not use this image.

FROM node:24-bookworm-slim AS web
WORKDIR /src
COPY package.json package-lock.json tsconfig.json vite.config.ts ./
COPY src/web ./src/web
COPY src/servobuddy/signal_tools ./src/servobuddy/signal_tools
RUN npm ci && npm run build

FROM python:3.14-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app/src \
    SERVOBUDDY_WORKSPACE=/var/data
COPY tests/requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt
COPY src /app/src
COPY --from=web /src/src/web/dist /app/src/web/dist
EXPOSE 10000
CMD ["sh", "-c", "exec python -m servobuddy.web_server --workspace \"${SERVOBUDDY_WORKSPACE:-/var/data}\" --port \"${PORT:-10000}\""]
