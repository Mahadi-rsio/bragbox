# Deploy Bragbox on Cloudflare Workers

The Worker serves Studio and published app shells from Static Assets. Hono runs the API, Better Auth manages login, D1 stores site data and releases, and R2 stores uploaded images. This deploy path starts with a fresh installation.

## Deploy

1. Enable R2 in your Cloudflare account. Create a D1 database and a private R2 bucket, then record the database ID and bucket name.
2. Install dependencies with `pnpm install --frozen-lockfile` and authenticate with `pnpm exec cf auth login`. In CI, set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` for an account with Workers deployment and D1 migration access.
3. Configure the deployment in your shell. Use the exact origin you'll use for Studio.

   ```sh
   export BRAGBOX_WORKER_NAME=bragbox
   export BRAGBOX_D1_ID=your-database-id
   export BRAGBOX_MEDIA_BUCKET=bragbox-media
   export BRAGBOX_SITE_URL=https://bragbox.your-subdomain.workers.dev
   ```

4. Generate two independent secrets. Save them in a private JSON file outside the repository with keys `BETTER_AUTH_SECRET` and `BOOTSTRAP_SECRET`. Use `openssl rand -hex 32` for each value. Keep the authentication secret stable across deploys and secure alongside backups.
5. Apply migrations and deploy with one command.

   ```sh
   bash deploy/cloudflare/deploy.sh --secrets-file /private/path/bragbox-secrets.json
   ```

6. Open `/admin` on the configured origin and enter the bootstrap secret to create the administrator. Setup is disabled once the installation is claimed. You can remove the bootstrap secret after installation.

For subsequent deployments, use `bash deploy/cloudflare/deploy.sh` to apply any new migrations and upload the current build. For a preflight without deploying, run `pnpm build:workers` and `pnpm exec cf deploy --prebuilt --dry-run`. Run `pnpm test:workers` to exercise the Worker, D1, and R2 locally.

## Deploy from GitHub Actions

After creating D1 and R2, add `CLOUDFLARE_ACCOUNT_ID`, `BRAGBOX_D1_ID`, `BRAGBOX_SITE_URL`, and any optional Worker, bucket, or registry settings as repository variables. Add `CLOUDFLARE_API_TOKEN`, `BETTER_AUTH_SECRET`, and `BOOTSTRAP_SECRET` as repository secrets. Use **Actions → Deploy to Cloudflare Workers → Run workflow** to apply migrations and deploy.

## Plugins, data, and cost

- Blank apps can use the D1-backed Studio, authentication, and publishing without an external database. App collections use a separate PostgreSQL database. The database has to be reachable from Workers and allow the required migrations. Test the connector with your database before publishing a data-driven app.
- To use the R2 marketplace, supply `PLUGIN_REGISTRY_URL` and trusted `PLUGIN_SIGNING_PUBLIC_KEYS` at build time. Declarative packages are fetched at runtime. Executable packages require an exact version included in the Worker bundle. The bundled Launch Waitlist release still requires signature, manifest identity, and artifact hash verification at activation.
- Uploads accept JPEG, PNG and WebP up to 8 MiB and preserve the original file. The Node build uses Sharp for image resizing. R2 objects are private to the bucket and the Worker serves media URLs publicly.
- Check CPU usage for signup, sign-in, and publishing before adopting the Workers Free plan. Local tests validate behavior. They cannot establish production CPU consumption or account cost. [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) · [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) · [R2 pricing](https://developers.cloudflare.com/r2/pricing/)

The production Studio at `bragbox.rsioex.workers.dev` uses the Bragbox Marketplace Worker and its public verification key by default. For another Studio deployment, set `MARKETPLACE_URL` and `MARKETPLACE_PUBLIC_KEY` to connect its store. Set `MARKETPLACE_WORKER` to use a direct service binding when the Marketplace Worker is in the same Cloudflare account.
