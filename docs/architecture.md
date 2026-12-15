# Architecture and release scope

- `apps/server` handles Better Auth, bootstrap, administrator APIs, route resolution, and streaming React SSR.
- `apps/admin` is the Vite Studio application with the setup form, dashboard, and visual editor. It uses dnd-kit for block ordering. The editor stores a versioned NovaCMS document independent of drag-and-drop state. Puck offers a ready-made editor and data model. This release uses dnd-kit to keep controls and rendering tied to the CMS block registry.
- `packages/database` uses Kysely for portable migrations and queries across PostgreSQL, MySQL, and SQLite. Better Auth uses the same Kysely connection. Kysely was selected for the starter to share a migration and query implementation across the three engines.
- `packages/sdk` exposes typed block definitions, field metadata, validation, and the shared renderer. Add a source block with `defineBlock`, register it in the array, and rebuild. Blocks have stable instance IDs and versioned definitions. Unavailable block data survives editing, with an editor placeholder.
- `deploy` contains the Compose image targets and Caddy configuration. Public content routes resolve at request time, so publishing needs no Caddy reload.

## Content and operations

A published title, slug, and block document are stored separately from their editable counterparts. Saving or restoring a draft leaves the published copy intact. Publishing copies the current draft to the live fields in the same transaction as the revision write. An expected-version condition prevents a stale editor from overwriting another editor's update.

The homepage resolves the published page at slug `home`. Other pages are served at `/<slug>` and posts at `/blog/<slug>`. The post archive is at `/blog`. The editor canvas reuses the public block renderers and theme CSS. It previews the draft, with width presets for desktop, tablet, and mobile.

The setup key claims the singleton installation in the database. Public signup remains closed. The site owner's Better Auth session is required for every administrator API. Keep a single application process during first run and schema upgrades. The installation claim, owner account, and site settings commit in one transaction. Use an empty database for a fresh deployment.

## Release limits

This initial release ships two theme variants, eight core blocks and three bundled plugin blocks, a flat document, one administrator, and a single site. It uses direct SSR for all public routes and manual draft saves. It includes revision restore, unpublish, permanent deletion, and searchable content lists.

The broader product roadmap includes nested and reusable blocks, responsive style controls, autosave and undo, full installation and database wizard options, role management, password-reset SMTP, media storage, taxonomies, menus, scheduling, richer content workflows, theme packages, an external plugin registry and executable package uploads, static generation, cached SSR, and interactive roots. Studio currently uses plain React and CSS. The wider frontend stack and production performance suite are outside this starter.
