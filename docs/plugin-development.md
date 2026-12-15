# Develop a Bragbox plugin

Bragbox builds its plugin catalog from [the SDK source](../packages/sdk/src/index.tsx). A plugin release ships with the application. Site administrators install a released plugin from **Studio → Plugin Store**.

## Create a block-only plugin

1. Add a block with `defineBlock()`. Choose a stable namespaced block ID such as `example/banner`, a label, an integer block version, field definitions, and a React renderer.
2. Add a catalog entry with the plugin ID, display name, release version, description, and block. Pick stable IDs because saved pages reference the block ID and version.
3. Run `pnpm build` and start Bragbox. In Studio, install the plugin, add its block in the builder, edit the fields, and publish a page. Check that the public page displays the edited values.

```tsx
{
  id: 'example-banner',
  name: 'Example Banner',
  version: '1.0.0',
  description: 'Display a short heading with a description.',
  block: defineBlock({
    name: 'example-banner/banner',
    label: 'Example Banner',
    version: 1,
    fields: {
      title: { type: 'text', label: 'Heading', default: 'Welcome' },
      description: { type: 'textarea', label: 'Description' }
    },
    render: ({ title, description }) => <section>
      <h2>{title}</h2>
      <p>{description}</p>
    </section>
  })
}
```

Studio generates controls for text, textarea, and URL fields. The canvas and the public site share the same renderer. Use `safeUrl()` before rendering editor-provided URLs. Keep a compatible renderer for each block version already saved on sites. Unavailable blocks retain their original values.

Business Hours, Feature Cards, and Testimonial are block-only examples in [the catalog](../packages/sdk/src/index.tsx).

## Add PostgreSQL storage and routes

1. Set `requiresPostgres: true` in the catalog entry. The site administrator saves and tests a PostgreSQL URL under **Studio → Database**. Bragbox encrypts the stored URL with a key derived from the app authentication secret.
2. Add storage code and a Kysely migration under `plugins/`. Give the plugin distinct table names and its own migration and lock tables. Scope data queries to the site identifier.
3. Register the storage implementation in the install and enable handler in [the server](../apps/server/src/index.tsx). The handler runs migrations against the saved PostgreSQL connection before activating the plugin. Add new migration files or entries for schema changes and keep previously applied migrations stable.
4. Register routes in the Hono server. Validate public submissions and require an active plugin. Use the protected administrator route group for reading stored data. For a native HTML form, register its submit path in the server's form endpoint allowlist and use the matching form action in the block.
5. Add an administrator view if the plugin stores records. The existing Plugin Store uses an inbox for contact messages and feedback, and a subscriber list for newsletters.
6. Use a disposable PostgreSQL database for tests. Run `pnpm build` and `pnpm test`. Set `PLAYWRIGHT_PLUGIN_DATABASE_URL` and run `pnpm test:e2e` for the browser flow that connects PostgreSQL, installs plugins, publishes forms, and reads persisted submissions.

[Contact Form](../plugins/contact-form/server.ts) and [Newsletter Signup and Feedback Collection](../plugins/visitor-forms/server.ts) are working examples.

## What installation changes

The install request requires the site's administrator session. Successful installation creates an active record in the CMS database. Enabled plugins appear in the builder and can render on public pages. Disabling or uninstalling a plugin hides its blocks from the public site and preserves the block values and PostgreSQL records.

## Publish a declarative plugin to R2

Use [Content Panel](../plugins/r2/packages/r2-content-panel/1.0.0.json) as a format 1 example. Choose an ID starting with `r2-`, set a release version, and fill the four field definitions. Upload its exact JSON bytes at `packages/<id>/<version>.json`. Compute their SHA-256 digest, add the release to [catalog-v2.json](../plugins/r2/catalog-v2.json), and upload the catalog after the package. Keep published package versions immutable.

Set `PLUGIN_REGISTRY_URL` to the HTTPS prefix serving these objects. Fly is configured for the dedicated Bragbox plugin bucket. Use the bucket only for public release objects. The public `r2.dev` endpoint is suitable for initial use and a custom domain can replace it for production distribution.

Studio fetches the catalog through the server. Installing verifies the checksum, validates the manifest, and persists the package in the CMS database. The block becomes available without rebuilding or restarting Bragbox. Installed packages keep working if R2 is unreachable. Format 1 supports the declarative panel layout. Format 2 packages hold catalog metadata and block field definitions for Bragbox’s native renderers. Run `pnpm exec tsx scripts/build-plugin-catalog.ts` to generate them for every native plugin and the core block set. The build keeps the native React renderers, Hono routes, and database migrations in the application. R2 packages can select only the compatible built-in definitions assigned to their ID.

When an R2 registry is configured, a new plugin installation downloads the verified release before running the plugin’s migrations. At startup, Bragbox imports the core definitions and backfills packages for existing installs. It keeps installed packages, saved blocks, and database records available during a registry outage. A deployment without a configured registry can still use its bundled plugins.

## Release a signed server plugin

Use [Launch Waitlist](../plugins/waitlist) as the reference. Its manifest uses format 3 and declares a signup block. Its self-contained ES module exports a default object with a `migrations` map and a synchronous `register({ db, siteId, publicRoutes, adminRoutes })` function. Define each migration with a stable name and an asynchronous `up(db)` function. The host runs Kysely migrations in the site's configured PostgreSQL database and tracks them separately by plugin ID. Use site-specific keys and filters for stored records.

Register visitor routes on `publicRoutes` and administrator routes on `adminRoutes`. For a plugin ID such as `r2-launch-waitlist`, these are mounted under `/api/extensions/r2-launch-waitlist` and `/api/admin/extensions/r2-launch-waitlist`. The signup block posts URL-encoded data to `/submit`. Studio calls `GET /inbox` on the administrator router and displays the returned records. Validate all request data and await database work before returning the response.

Generate an Ed25519 publisher key, keep its private PEM outside the repository, and configure Bragbox with the base64-encoded DER public key. `PLUGIN_SIGNING_PUBLIC_KEYS` accepts comma-separated keys for publisher rotation. The key grants trust to code that runs with the application's process privileges.

```sh
openssl genpkey -algorithm ED25519 -out /secure/publisher.pem
openssl pkey -in /secure/publisher.pem -pubout -outform DER | openssl base64 -A
pnpm exec tsx scripts/sign-server-plugin.ts plugins/waitlist /secure/publisher.pem
```

Upload both generated files from `plugins/r2/packages/`. Publish `<id>/<version>/server.mjs` first and its signed `<id>/<version>.json` manifest next. Then publish `plugins/r2/catalog-v4.json`. The manifest contains the SHA-256 digest of the module bytes. Install the plugin in Studio after configuring its PostgreSQL connection. Bragbox verifies the manifest checksum, Ed25519 signature, and separate module checksum, then loads the module, applies its migrations, and enables its routes without restarting. It stores the verified package in the CMS database for use during an R2 outage. Disabling or uninstalling the plugin removes route access and retains its PostgreSQL records.

Use a self-contained module because the runtime loads its signed bytes directly. The host supplies the Hono routers and Kysely connection through the registration contract. Rebuild and sign a new immutable package version when releasing changes.
