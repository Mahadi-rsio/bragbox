# Architecture and release scope

- `apps/server` handles Better Auth, bootstrap, administrator APIs, route resolution, and streaming React SSR.
- `apps/admin` uses Vite and React for Studio, Puck for visual editing, and a versioned application document for persisted screens and blocks.
- `packages/database` uses Kysely for portable migrations and queries across PostgreSQL, MySQL, and SQLite. Better Auth uses the same Kysely connection. Kysely was selected for the starter to share a migration and query implementation across the three engines.
- `packages/sdk` exposes typed block definitions, field metadata, validation, and the shared renderer. Add a source block with `defineBlock`, register it in the array, and rebuild. Blocks have stable instance IDs and versioned definitions. Unavailable block data survives editing, with an editor placeholder.
- `deploy` contains the Compose image targets and Caddy configuration. Public content routes resolve at request time, so publishing needs no Caddy reload.

## Content and operations

App drafts and published snapshots are stored separately. An expected-version check protects drafts from stale edits. The homepage renders site identity and published apps run at `/apps/<slug>/`. Legacy page and post URLs return 404. Existing content rows are retained.

The setup key claims the singleton installation in the database. Public signup remains closed. The site owner's Better Auth session is required for every administrator API. Keep a single application process during first run and schema upgrades. The installation claim, owner account, and site settings commit in one transaction. Use an empty database for a fresh deployment.

## Release limits

This release provides one site, a visual application editor, and authenticated published app runtimes.

The broader product roadmap includes nested and reusable blocks, responsive style controls, autosave and undo, full installation and database wizard options, role management, password-reset SMTP, media storage, taxonomies, menus, scheduling, richer content workflows, theme packages, an external plugin registry and executable package uploads, static generation, cached SSR, and interactive roots. Studio currently uses plain React and CSS. The wider frontend stack and production performance suite are outside this starter.
