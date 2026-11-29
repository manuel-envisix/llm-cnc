# syntax=docker/dockerfile:1
# Envisix CNC — multi-stage build. Default runtime mode is simulation (no hardware needed).

FROM node:26-bookworm-slim AS build
WORKDIR /repo
RUN npm install -g pnpm@12.23.0
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm build
# Self-contained production folder for the server (bundled code + production dependencies).
RUN pnpm --filter @envisix/server deploy --prod --legacy /out \
 && cp -r apps/server/dist /out/dist \
 && cp -r apps/web/dist /out/web

FROM node:26-bookworm-slim AS runtime
ENV NODE_ENV=production \
    ENVISIX_HOST=0.0.0.0 \
    ENVISIX_PORT=4100 \
    ENVISIX_DATA_DIR=/data \
    ENVISIX_WEB_DIST=/app/web \
    ENVISIX_MACHINE_MODE=simulation
WORKDIR /app
COPY --from=build --chown=node:node /out /app
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 4100
VOLUME ["/data"]
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4100/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
STOPSIGNAL SIGTERM
CMD ["node", "dist/main.js"]
