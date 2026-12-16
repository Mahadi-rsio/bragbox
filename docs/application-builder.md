# Build and publish an application

In Studio, open **Apps** and create a **Task manager** or **Blank** app. The task template includes shared navigation, a task list, a detail screen, and a create screen. Published apps run at `/apps/<slug>/`.

Studio uses Apps as its visual editor. The homepage shows the site name and description. Legacy page and blog URLs return 404.

## Design and connect the app

**Design** opens the canvas, screens, and preview. **Logic** contains Data, State, Actions, and Advanced JSON. **Members** contains invitations. **Releases** contains the live app link and published versions.

- Arrange components in Puck. Use **Shared layout** for navigation or other blocks that belong on every screen. The app document holds stable block IDs and nested slots. Puck edits a projection of this document.
- Add **Header** and **Footer** under **Shared layout** for consistent branding across screens. The Header can display screen links. A top-level shared Footer appears after each screen and can include a contact or website link.
- Use **State** for screen, app session, or URL variables. In supported text and visibility fields, use bindings such as `{{state.status}}`, `{{user.name}}`, `{{route.id}}`, and `{{role.manager}}`. A button with a visibility binding is hidden when its value is empty, false, or zero.
- Use **Data** to define collections, typed fields, filters, and sorting. Connect a Collection List to a query ID. Set its columns with a comma-separated list of field keys. Connect a Form to a collection and an action ID.
- Use **Actions** to add ordered steps and success or error branches. Set a Button’s action ID to bind it to a flow. The server resolves database operations by action ID and step index from the published revision. Advanced JSON controls allow direct editing of the same settings.
- Connect PostgreSQL in **Studio → Database** before publishing an app with collections. App collections use a PostgreSQL table scoped by app ID and collection. The CMS database stores drafts, live snapshots, revisions, and memberships.
- Use **Preview** to inspect the draft layout. Publish creates one snapshot for the app. Restore a prior snapshot from **Published versions** if needed.

## Invite and test users

Create an invite link in **Membership** and share it privately. The link expires after 48 hours and can be used once. A person with an existing account signs in with the invited email address. A new user creates an account through the invite.

Managers can create, update, assign, and delete task records. Members see only records whose `assignee` field matches their user ID and can update only their assigned task's `status` field. The server applies these checks to lists, record details, and mutations.

## Extend actions with a signed plugin

A signed server module can export an `appActions` map on its default export alongside `register` and `migrations`. Declare each operation in the signed manifest's `appOperations` map with an `input` and `output` object mapping field names to `string`, `number`, or `boolean`. Use the **plugin** step in an action flow and provide the installed plugin ID and operation key. The host checks the signed package, active installation, app membership and manager role, validates the input, then calls the operation with `{ appId, user, input }`. The runtime validates the returned fields and exposes them as `{{result.action-id.field}}` bindings. Plugin code should validate its own input using the application's needs and scope its records to `appId`.

See [plugin development](plugin-development.md) for packaging and signing releases.
