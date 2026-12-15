FROM node:24.22.3-bookworm-slim AS build
WORKDIR /app
RUN npm install --global pnpm@11.25.0
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build && CI=true pnpm prune --prod

FROM node:24.22.3-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production SQLITE_FILE=/app/data/novacms.sqlite
COPY --from=build --chown=node:node /app /app
RUN install -d -o node -g node -m 0700 /app/data
USER node
EXPOSE 3000
CMD ["node", "--import", "tsx", "apps/server/src/index.tsx"]

FROM caddy:2.10.2-alpine AS proxy
COPY --from=build /app/dist/admin /srv
COPY deploy/caddy/Caddyfile /etc/caddy/Caddyfile

FROM runtime AS fly
USER root
# Fly mounts the volume over /app/data. Make it writable before dropping privileges.
CMD ["sh", "-ec", "chown node:node /app/data; chmod 0700 /app/data; exec setpriv --reuid=node --regid=node --init-groups node --import tsx apps/server/src/index.tsx"]
