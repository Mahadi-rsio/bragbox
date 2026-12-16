# NovaCMS

NovaCMS is a self-hosted content management system for building pages and posts in a browser. Studio is a React application. Hono streams the public site as HTML using the same block components as the editor. Public pages need no application JavaScript.

## Run with Docker Compose

1. Copy `.env.example` to `.env`. Generate two independent secrets with `openssl rand -hex 32` and set `BETTER_AUTH_SECRET` and `BOOTSTRAP_SECRET`.
2. Run `docker compose up --build -d`.
3. Open `http://localhost:8080/admin`. Enter the bootstrap key, name the site, choose a theme, and create your administrator account.
4. Sign in, open **Pages** or **Posts**, and choose **New content**. Add blocks, edit their fields, and publish. Use the page's live link to check the result.

The default installation uses SQLite in the `content` volume. For an existing PostgreSQL 17 or MySQL 8.4 server, provision an empty database and set `DATABASE_URL` to a `postgres://` or `mysql://` connection URL before starting. The database user must be able to create and alter tables. NovaCMS and Better Auth run their migrations on startup. Encode reserved characters in URL credentials and enable TLS for remote connections. For MySQL with a private CA, set `MYSQL_TLS_CA_FILE` to the trusted CA file on the server. When using Compose, mount that file into the CMS container and pass its container path through the environment.

For a public domain, set `SITE_URL=https://example.com`, `CADDY_SITE_ADDRESS=example.com`, `HTTP_PORT=80`, and `HTTPS_PORT=443`, then point DNS at your host. Caddy serves built assets and provisions HTTPS when the host and network meet its certificate requirements. Keep the authentication secret stable across restarts. Back up the database and keep a secure copy of the deployment configuration. You can remove the bootstrap key once setup finishes.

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

For one-click deployments from GitHub, create an app-scoped deploy token with `fly tokens create deploy -a bragbox` and store it as the repository Actions secret `FLY_API_TOKEN`. Set the repository Actions variable `FLY_APP_NAME` if you chose a different app name. Then open **Actions → Deploy to Fly.io → Run workflow**.

## Edit blocks and install plugins

Open a page or post in Studio. Select **Edit** on an existing block, or add a block from the palette. Its fields open in the canvas and update the preview as you type. Save a draft to keep the changes private or publish to update the live site.

Open **Plugin Store** to install Announcement Bar, Call to Action, Contact Form, Business Hours, Feature Cards, Testimonial, Newsletter Signup, or Feedback Collection. Each adds a block to the builder. Disabling or uninstalling an extension hides its blocks from the published site and keeps their saved values. Reinstall or enable it to show the blocks again. The catalog ships with NovaCMS.

## Build responsive pages and manage images

In the editor, choose **Page layout** for a grid of one to four columns. Adjust the gap or select a block and check **Span all columns**. The grid uses at most two columns below 701 px of content width and one below 461 px. Choose **Original flow** to return to the theme layout.

Studio saves drafts after 1.8 seconds of inactivity. **Undo** and **Redo** keep up to 50 edits while the editor is open. Use Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z or the toolbar. Wait for **Draft saved** before leaving. Publishing remains manual.

Open **Media library** in an Image or Testimonial block to search and reuse uploads. Still JPEG, PNG and WebP files up to 8 MiB and 32 megapixels are converted to WebP with a maximum long edge of 2560 px. Uploaded images are public immediately, even in drafts. Back up the media directory alongside your database. The default is `data/media` on the application volume. Set `MEDIA_DIR` to change it.

## Connect PostgreSQL

For plugins, open **Database** in Studio. Paste a PostgreSQL connection URL, choose **Test connection**, and then **Save connection**. For a remote database, use `sslmode=verify-full` with a trusted certificate. Neon URLs with `sslmode=require&channel_binding=require` can be pasted directly. NovaCMS verifies TLS and enables SCRAM channel binding when the server offers it. Studio encrypts the saved URL with a key derived from `BETTER_AUTH_SECRET`. Keep that secret stable and keep a secure backup of it with your database backups.

In **Plugin Store**, install **Contact Form**. Installation runs its PostgreSQL migrations before enabling the plugin. The database role needs permission to create tables and indexes in the target database. Add the **Contact Form** block to a page and publish it. New messages appear under **Plugin Store → Contact Form → Open inbox**. Uninstalling the plugin preserves its tables and submissions.

**Newsletter Signup** and **Feedback Collection** also require this PostgreSQL connection and create their own tables during installation. Add their blocks to published pages. View unique opt-in addresses with **View subscribers** and anonymous responses with **Open inbox**. Newsletter Signup collects addresses for use with a mailing service.

The Studio connection is for plugin data. To choose PostgreSQL for the CMS itself, set `DATABASE_URL` on the server and use `pnpm db:check` before starting. A different CMS database opens the site stored there. Changing the URL does not migrate existing site content.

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
