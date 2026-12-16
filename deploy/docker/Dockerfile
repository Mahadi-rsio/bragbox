FROM node:24.22.3-bookworm-slim AS build
WORKDIR /app
RUN npm install --global pnpm@11.25.0
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build && pnpm build:node && CI=true pnpm prune --prod \
    && install -d -m 0700 /runtime/data \
    && mv node_modules package.json dist /runtime/

FROM node:24.22.3-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production NODE_OPTIONS=--max-old-space-size=256 SQLITE_FILE=/app/data/novacms.sqlite MEDIA_DIR=/app/data/media MARKETPLACE_DATA_DIR=/app/data/marketplace
COPY --from=build --chown=node:node /runtime/ /app/
USER node
EXPOSE 3000
CMD ["node", "dist/server.mjs"]

FROM runtime AS fly
USER root
# Fly mounts the volume over /app/data. Make it writable before dropping privileges.
CMD ["sh", "-ec", "chown node:node /app/data; chmod 0700 /app/data; exec setpriv --reuid=node --regid=node --init-groups node dist/server.mjs"]
