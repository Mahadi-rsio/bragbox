# NovaCMS

NovaCMS is a self-hosted visual application builder. Create and publish applications in the React Studio. Published apps run at `/apps/<slug>/`.

## Run with Docker Compose

1. Copy `.env.example` to `.env`. Generate two independent secrets with `openssl rand -hex 32` and set `BETTER_AUTH_SECRET` and `BOOTSTRAP_SECRET`.
2. Run `docker compose up --build -d`.
3. Open `http://localhost:8080/admin`. Enter the bootstrap key, name the site, choose a theme, and create your administrator account.
4. Sign in, open **Apps**, and create a **Blank** or **Task manager** app. Add blocks, edit their fields, and choose **Publish app**.

Docker Compose starts one Node/Hono service with a 512 MiB memory limit. The `content` volume holds SQLite, installed plugin artifacts, and media. For HTTPS, point an existing edge proxy at the published HTTP port and set `SITE_URL` to the public HTTPS origin. Keep the authentication secret stable and include that secret with backups of the persistent volume. Stop Studio or use a SQLite-aware backup to capture committed WAL transactions.

The Marketplace catalog is available on Docker Studio. Install trusted executable releases only after reviewing the publisher and signing approval. Plugin JavaScript shares the Studio process’s permissions. Set `BRAGBOX_DISABLE_BACKEND_PLUGINS=1` and restart Studio for recovery. The existing Database settings are available for PostgreSQL app collections and optional plugin submission storage.

## Run on Fly.io

Fly Proxy terminates HTTPS. The app runs on one Machine and stores SQLite in a Fly Volume. It derives its site URL from the Fly app name. For a custom domain, configure the domain in Fly and set `SITE_URL` to its HTTPS origin.

Create the app once from the repository root. If `bragbox` is unavailable, pick a globally unique app name. Use that name anywhere the examples say `bragbox`.

```sh
fly launch --copy-config --no-deploy --ha=false --name bragbox
nova_bootstrap_key="$(openssl rand -hex 32)"
fly secrets set -a bragbox \
  BETTER_AUTH_SECRET="$(openssl rand -hex 32)" \
  BOOTSTRAP_SECRET="$nova_bootstrap_key"
fly deploy --remote-only --ha=false -a bragbox
```

Fly creates the volume on first deployment. Keep the app at one Machine while it uses SQLite. For first-run setup, open `https://bragbox.fly.dev/admin` and enter the value of `nova_bootstrap_key` from your shell.

For GitHub deployments, create an app-scoped deploy token with `fly tokens create deploy -a bragbox` and store it as the repository Actions secret `FLY_API_TOKEN`. Set the repository Actions variable `FLY_APP_NAME` if you chose a different app name. Pushes to `main` build and deploy the Docker image. You can also run **Actions → Deploy to Fly.io** manually. CI runs on pull requests or by manual dispatch.

## Marketplace hosting

The public Marketplace runs on Cloudflare Workers with D1 and R2. Studio and published apps run on the standalone Docker server.

## Edit blocks and install plugins

Open an app in Studio to edit blocks, preview the draft, and publish it. New apps are public after publishing. Add the Marketplace Simple Auth block to require a separate app sign-in. See [the App Builder guide](docs/application-builder.md).

Open **Plugin Store** to install a release from Marketplace. Use the **Marketplace blocks** group in Puck to add blocks from an installed pack. Disabling or uninstalling a release preserves saved block values. Reinstall the same version to render those blocks again. See [Marketplace setup and publishing](docs/plugin-development.md).

## Manage images

Still JPEG, PNG and WebP files up to 8 MiB and 32 megapixels are converted to WebP with a maximum long edge of 2560 px. Uploaded images are public immediately, even in drafts. Back up the media directory alongside your database. The default is `data/media` on the application volume. Set `MEDIA_DIR` to change it.

## Connect PostgreSQL

For app collections, open **Database** in Studio. Paste a PostgreSQL connection URL, choose **Test connection**, and then **Save connection**. For a remote database, use `sslmode=verify-full` with a trusted certificate. Neon URLs with `sslmode=require&channel_binding=require` can be pasted directly. NovaCMS verifies TLS and enables SCRAM channel binding when the server offers it. Studio encrypts the saved URL with a key derived from `BETTER_AUTH_SECRET`. Keep that secret stable and keep a secure backup of it with your database backups.

To choose PostgreSQL for the CMS itself, set `DATABASE_URL` on the server and use `pnpm db:check` before starting. A different CMS database opens the site stored there. Changing the URL does not migrate existing site content.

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

## Contributor guides

- [Develop a plugin](docs/plugin-development.md)
- [Current features and backlog](todo.md)

See the [Application Builder guide](docs/application-builder.md) to publish a login-protected task manager or start from a blank app.
