# Production container for BloodScan (Web UI + Node API + Blood CLI binary).
# NOTE: Before building for Linux hosting (Fly.io / Railway), compile engine/bloodscan
# for your target Linux architecture, e.g.:
#   cd engine && blood build --release --target x86_64-unknown-linux-gnu -o bloodscan

FROM node:22-bookworm-slim AS web-builder
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM node:22-bookworm-slim AS runtime
RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --chown=node:node web/package.json web/package-lock.json ./web/
RUN cd web && npm ci --omit=dev && npm cache clean --force

COPY --chown=node:node --from=web-builder /app/web/dist ./web/dist
COPY --chown=node:node --from=web-builder /app/web/dist-server ./web/dist-server
COPY --chown=node:node engine/ ./engine/

ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0 \
    BLOODSCAN_ENABLE_LOCAL=0 \
    BLOODSCAN_TRUST_PROXY=1

USER node
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8080/api/health || exit 1

CMD ["node", "web/dist-server/prodServer.mjs"]
