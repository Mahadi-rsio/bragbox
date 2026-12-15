# NovaCMS

NovaCMS is a self-hosted content management system for building pages and posts in a browser. Studio is a React application. Hono streams the public site as HTML using the same block components as the editor. Public pages need no application JavaScript.

## Run with Docker Compose

1. Copy `.env.example` to `.env`. Generate two independent secrets with `openssl rand -hex 32` and set `BETTER_AUTH_SECRET` and `BOOTSTRAP_SECRET`.
2. Run `docker compose up --build -d`.
3. Open `http://localhost:8080/admin`. Enter the bootstrap key, name the site, choose a theme, and create your administrator account.
4. Sign in, open **Pages** or **Posts**, and choose **New content**. Add blocks, edit their fields, and publish. Use the page's live link to check the result.

The default installation uses SQLite in the `content` volume. For an existing PostgreSQL 17 or MySQL 8.4 server, provision an empty database and set `DATABASE_URL` to a `postgres://` or `mysql://` connection URL before starting. The database user must be able to create and alter tables. NovaCMS and Better Auth run their migrations on startup. Encode reserved characters in URL credentials and enable TLS for remote connections. For MySQL with a private CA, set `MYSQL_TLS_CA_FILE` to the trusted CA file on the server. When using Compose, mount that file into the CMS container and pass its container path through the environment.

For a public domain, set `SITE_URL=https://example.com`, `CADDY_SITE_ADDRESS=example.com`, `HTTP_PORT=80`, and `HTTPS_PORT=443`, then point DNS at your host. Caddy serves built assets and provisions HTTPS when the host and network meet its certificate requirements. Keep the authentication secret stable across restarts. Back up the database and keep a secure copy of the deployment configuration. You can remove the bootstrap key once setup finishes.

## Develop locally

Use Node.js 24 and pnpm 11.25.0.

```sh
pnpm install --frozen-lockfile
pnpm build
export BETTER_AUTH_SECRET="$(openssl rand -hex 32)"
export BOOTSTRAP_SECRET="$(openssl rand -hex 32)"
pnpm start
```

Open `http://localhost:3000/admin`. Use your current shell's bootstrap key. The local SQLite file is `data/novacms.sqlite`.

```sh
pnpm test
pnpm exec playwright install chromium
pnpm test:e2e
```

Set `TEST_DATABASE_URL` to run the integration suite against a **fresh disposable database**. The suite performs real installations and writes content. Run `pnpm build` before the browser test.

See [architecture and release scope](docs/architecture.md) for package boundaries, extension points, and current limits. Licensed under Apache-2.0.
