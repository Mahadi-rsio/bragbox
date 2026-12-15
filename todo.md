# Bragbox status and backlog

## Shipped

- [x] Searchable image library, responsive page grids, draft autosave and undo/redo.

- [x] Self-hosted NovaCMS starter with a Node.js and Hono server, React Studio, strict TypeScript, and pnpm workspaces.
- [x] Bootstrap-key setup, Better Auth sessions, one site administrator, and protected administrator APIs.
- [x] SQLite default storage and PostgreSQL and MySQL adapters for CMS data, with tracked migrations.
- [x] Page and post editing, searchable content lists, draft saves, separate live revisions, publishing, unpublishing, deletion, and revision restore.
- [x] Canvas block editing with live preview, drag-and-drop ordering, duplicate and delete actions, and desktop, tablet, and mobile preview widths.
- [x] Two theme variants and streaming React SSR for published pages and blog posts.
- [x] Plugin Store with install, enable, disable, and uninstall for the bundled catalog.
- [x] Five display plugins: Announcement Bar, Call to Action, Business Hours, Feature Cards, and Testimonial.
- [x] Studio UI for entering, testing, and saving a PostgreSQL plugin connection. The URL is encrypted server-side, and Neon connection options are accepted.
- [x] Three database-backed plugins with tracked PostgreSQL migrations: Contact Form, Newsletter Signup, and Feedback Collection. Studio displays messages, subscribers, and feedback respectively.
- [x] Docker Compose with Caddy, Fly deployment configuration, and a manually triggered GitHub deployment workflow.
- [x] Build and type checks, Vitest integration tests, and Playwright publishing coverage. The browser tests cover the database-backed plugin workflows against PostgreSQL.

See the [plugin authoring guide](docs/plugin-development.md) and [deployment instructions](README.md).

- [x] R2 catalog and install flow for declarative panel blocks, with SHA-256 verification and durable local storage.

- [x] Versioned R2 releases for every current plugin and core block definition. Existing installations are backfilled on startup.

- [x] Signed R2 server packages with publisher-key verification, PostgreSQL migrations, public and administrator routes, and a Launch Waitlist example.

## Planned

- [ ] Expand the R2 release format with more block layouts, in-place version upgrades and rollback.
- [ ] Add an extension SDK for independent packages, including route, settings, and hook registration.
- [ ] Expand the builder with nested and reusable blocks and per-breakpoint styles.
- [ ] Add user roles, permission management, and SMTP password reset.
- [ ] Add media folders, taxonomies, menus, and scheduled publishing.
- [ ] Add packaged themes, static generation, and cached SSR.
- [ ] Add newsletter export, unsubscribe, and delivery integrations. The existing plugin collects opt-in addresses.
