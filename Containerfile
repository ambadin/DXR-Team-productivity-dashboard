# DXR Team Productivity Hub - Linux amd64 image for rootless Podman.
# Build with:  podman build --format docker --platform linux/amd64 -t localhost/dxr-productivity-hub:<version> -f Containerfile .
# (--format docker keeps the HEALTHCHECK; the Quadlet also defines the health check explicitly.)
ARG NODE_IMAGE=docker.io/library/node:22.17.1-bookworm-slim

# ---- Stage 1: production dependencies only ----
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# ---- Stage 2: runtime ----
FROM ${NODE_IMAGE}
ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/app/data
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY server ./server
COPY public ./public
# Default sprint calendar. A named volume mounted on /app/data is seeded from this folder on first start.
COPY data/sprint-months.json ./data/sprint-months.json

# Run as the unprivileged "node" user shipped with the base image. No secrets are baked in:
# TFS_PAT and SUMMARY_TOKEN are injected at run time as Podman secrets.
RUN chown -R node:node /app
USER node

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "server/index.js"]
