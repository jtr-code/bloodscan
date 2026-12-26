# Production multi-stage image for BloodScan (compiled Linux Blood engine + React UI + Node server).

FROM ubuntu:24.04 AS engine-builder
ARG TARGETARCH
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl clang lld libc6-dev \
  && rm -rf /var/lib/apt/lists/*

RUN set -eu; \
  case "${TARGETARCH:-amd64}" in \
    amd64) \
      BLOOD_URL="https://github.com/anomalyco/blood/releases/download/v0.0.23/blood-0.0.23-linux-x86_64.tar.gz"; \
      BLOOD_SHA="22bc7b4896607dfc0d69dab91db54416b94367b81646e77d12054f682866ec9a"; \
      ;; \
    arm64) \
      BLOOD_URL="https://github.com/anomalyco/blood/releases/download/v0.0.23/blood-0.0.23-linux-arm64.tar.gz"; \
      BLOOD_SHA="d91624e00ac7560d213b17b6e0e44bd147710971a15a4fbd6985bf6efb506d7e"; \
      ;; \
    *) echo "Unsupported TARGETARCH: ${TARGETARCH}" >&2; exit 1 ;; \
  esac; \
  curl -fsSL -o /tmp/blood.tgz "${BLOOD_URL}"; \
  echo "${BLOOD_SHA}  /tmp/blood.tgz" | sha256sum -c -; \
  mkdir -p /opt/blood; \
  tar -xzf /tmp/blood.tgz -C /opt/blood; \
  rm -f /tmp/blood.tgz

WORKDIR /src/engine
COPY engine/ ./
RUN /opt/blood/blood build --release -o bloodscan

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
COPY --chown=node:node --from=engine-builder /src/engine/bloodscan ./engine/bloodscan
RUN chmod 0755 /app/engine/bloodscan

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
