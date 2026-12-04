# syntax=docker/dockerfile:1
# Envisix CNC — multi-stage build with two runtime targets:
#   server (default): Envisix server + web workspace, simulation by default
#   agent:            Agent-Native sidecar (chat, agent runtime, MCP)

FROM node:26-bookworm-slim AS build
WORKDIR /repo
# Toolchain for native modules without Linux prebuilds (node-pty, pulled in by Agent-Native, builds
# with node-gyp). Build stage only; the runtime images stay slim.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
RUN npm install -g pnpm@12.23.0
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @envisix/server build && pnpm --filter @envisix/web build
RUN pnpm --filter @envisix/agent build
# The agent's server build still loads some packages (react and others) from node_modules at
# runtime, so it ships with its production dependencies, like the server.
RUN pnpm --filter @envisix/agent deploy --prod --legacy /agent \
 && cp -r apps/agent/.output /agent/.output
# Self-contained production folder for the server (bundled code + production dependencies).
RUN pnpm --filter @envisix/server deploy --prod --legacy /out \
 && cp -r apps/server/dist /out/dist \
 && cp -r apps/web/dist /out/web

# ---- agent (Agent-Native sidecar) -------------------------------------------------------------
FROM node:26-bookworm-slim AS agent
ENV NODE_ENV=production \
    PORT=4200 \
    HOST=0.0.0.0 \
    ENVISIX_UPLOAD_DIR=/data/uploads
# DATABASE_URL must point at Postgres (see compose.yaml); the production build refuses PGlite.
WORKDIR /app
COPY --from=build --chown=node:node /agent /app
COPY --chown=node:node docker/agent-entrypoint.sh /app/entrypoint.sh
RUN mkdir -p /data && chown node:node /data && chmod +x /app/entrypoint.sh
USER node
EXPOSE 4200
VOLUME ["/data"]
ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["node", ".output/server/index.mjs"]

# ---- server (default target) ------------------------------------------------------------------
FROM node:26-bookworm-slim AS server
ENV NODE_ENV=production \
    ENVISIX_HOST=0.0.0.0 \
    ENVISIX_PORT=4100 \
    ENVISIX_DATA_DIR=/data \
    ENVISIX_WEB_DIST=/app/web \
    ENVISIX_MACHINE_MODE=simulation
WORKDIR /app
COPY --from=build --chown=node:node /out /app
COPY --chown=node:node docker/server-entrypoint.sh /app/entrypoint.sh
RUN mkdir -p /data /run/envisix && chown node:node /data /run/envisix && chmod +x /app/entrypoint.sh
USER node
EXPOSE 4100
VOLUME ["/data"]
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4100/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
STOPSIGNAL SIGTERM
ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["node", "dist/main.js"]
