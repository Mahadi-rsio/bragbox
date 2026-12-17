import { blueprintCatalog, blueprintIssues, parseBlueprintValues } from '../../../packages/sdk/src/blueprint'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { hashPassword } from 'better-auth/crypto'
import { Hono } from 'hono'
import { sql, type Kysely } from 'kysely'
import { Migrator } from 'kysely/migration'
import { z } from 'zod'
import type { Database } from '../../../packages/database/src/index'
import { postgresDatabase } from '../../../packages/database/src/postgres'
import type { D1Database } from '@cloudflare/workers-types'
import { applicationSchema, taskTemplate, type Application, type Collection, type Scalar } from '../../../packages/sdk/src/application'
import { releasePath, type BlockRelease, type BlueprintIntegration } from '../../../packages/sdk/src/marketplace'
import { simpleAuthBlock, simpleAuthRelease, simpleAuthSettings } from '../../../packages/sdk/src/simple-auth'

type AppRows = {
  brg_app_record: { id: string; appId: string; collection: string; data: Record<string, Scalar>; version: number }
}
type Session = { id: string; email: string; name: string }
type Context = {
  db: Kysely<Database>
  sqlite: boolean
  d1?: D1Database
  owner: () => Promise<string | undefined>
  auth: (id: string, slug: string, request: Request) => Promise<Response>
  session: (id: string, slug: string, headers: Headers) => Promise<Session | undefined>
  connection: () => Promise<string | undefined>
  blocks: () => Promise<{ marketplaceBlocks: BlockRelease[]; blueprintIntegrations?: BlueprintIntegration[] }>
  marketplaceAction?: (release: string, operation: string, input: unknown) => Promise<unknown>
}
const role = z.enum(['manager', 'member'])
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(120)
const hash = (token: string) => createHash('sha256').update(token).digest('hex')
const appData = z.object({ title: z.string().trim().min(1).max(120), slug })
const validVersion = z.number().int().positive()
const migrations = {
  async getMigrations() {
    return { '001_records': { async up(db: Kysely<unknown>) {
      await db.schema.createTable('brg_app_record').addColumn('id', 'uuid', c => c.primaryKey())
        .addColumn('appId', 'varchar(36)', c => c.notNull()).addColumn('collection', 'varchar(60)', c => c.notNull())
        .addColumn('data', 'jsonb', c => c.notNull()).addColumn('version', 'integer', c => c.notNull()).execute()
      await db.schema.createIndex('brg_app_record_scope').on('brg_app_record').columns(['appId', 'collection', 'id']).execute()
    } } }
  }
}

function valuesFor(collection: Collection, input: unknown) {
  const shape = Object.fromEntries(collection.fields.map(field => {
    let value: z.ZodType<Scalar> = field.type === 'number' ? z.number().finite()
      : field.type === 'boolean' ? z.boolean()
      : field.type === 'date' ? z.iso.date()
      : field.type === 'user' ? z.string().max(64)
      : field.type === 'select' ? z.enum(field.options)
      : z.string().trim().min(field.required ? 1 : 0).max(8000)
    if (!field.required) value = value.nullable()
    return [field.name, value]
  }))
  return z.strictObject(shape).parse(input)
}

async function saveD1(database: D1Database, id: string, version: number, document: string, publish: boolean) {
  const update = publish
    ? database.prepare('UPDATE application SET draft = ?, live = ?, version = version + 1 WHERE id = ? AND version = ?').bind(document, document, id, version)
    : database.prepare('UPDATE application SET draft = ?, version = version + 1 WHERE id = ? AND version = ?').bind(document, id, version)
  const queries = publish ? [
    database.prepare('INSERT INTO app_revision (appId, version, document) SELECT id, version + 1, ? FROM application WHERE id = ? AND version = ?')
      .bind(document, id, version),
    update
  ] : [update]
  const results = await database.batch(queries)
  return results.at(-1)?.meta.changes === 1
}

async function acceptD1(database: D1Database, tokenHash: string, invite: Database['app_invite'], userId: string,
  account?: { name: string; credential: string }) {
  const now = new Date().toISOString()
  const validInvite = 'SELECT 1 FROM app_invite WHERE tokenHash = ? AND expiresAt > ?'
  const member = database.prepare(`INSERT INTO app_member (appId, userId, role)
    SELECT ?, ?, ? WHERE EXISTS (${validInvite}) ON CONFLICT (appId, userId) DO NOTHING`)
    .bind(invite.appId, userId, invite.role, tokenHash, now)
  const consume = database.prepare('DELETE FROM app_invite WHERE tokenHash = ? AND expiresAt > ?').bind(tokenHash, now)
  const createAccount = account ? [
    database.prepare(`INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt)
      SELECT ?, ?, ?, 0, ?, ? WHERE EXISTS (${validInvite})`).bind(userId, account.name, invite.email, now, now, tokenHash, now),
    database.prepare(`INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt)
      SELECT ?, ?, 'credential', ?, ?, ?, ? WHERE EXISTS (${validInvite})`).bind(randomUUID(), userId, userId, account.credential, now, now, tokenHash, now)
  ] : []
  const results = await database.batch([...createAccount, member, consume])
  return results.at(-1)?.meta.changes === 1
}

export function applications(ctx: Context) {
  const { db } = ctx
  const router = new Hono()
  const byId = (id: string) => db.selectFrom('application').selectAll().where('id', '=', id).executeTakeFirst()
  async function pg<T>(action: (database: Kysely<AppRows>) => Promise<T>) {
    const url = await ctx.connection()
    if (!url) return undefined
    const database = postgresDatabase<AppRows>(url)
    try { return await action(database) }
    finally { await database.destroy() }
  }
  const bySlug = (appSlug: string) => db.selectFrom('application').selectAll().where('slug', '=', appSlug).executeTakeFirst()
  async function membership(appId: string, userId: string) {
    return userId === await ctx.owner() ? { role: 'manager' as const } : db.selectFrom('app_member').select('role')
      .where('appId', '=', appId).where('userId', '=', userId).executeTakeFirst()
  }
  async function access(appSlug: string, headers: Headers) {
    const app = await bySlug(appSlug)
    if (!app?.live) return { error: 404 as const }
    const user = await ctx.session(app.id, app.slug, headers)
    if (!user) return { error: 401 as const }
    const member = await membership(app.id, user.id)
    if (!member) return { error: 403 as const }
    return { app, user, role: member.role, document: applicationSchema.parse(JSON.parse(app.live)) }
  }

  function authBlock(document: Application) {
    const nodes = [...document.shared, ...document.screens.flatMap(screen => screen.nodes)]
    for (let index = 0; index < nodes.length; index++) {
      const node = nodes[index]
      if (node.type === `market:${simpleAuthRelease}/${simpleAuthBlock}`) return node
      if (node.slots) nodes.push(...node.slots.children, ...(node.slots.secondary ?? []))
    }
  }

  router.get('/api/admin/apps', async c => c.json(await db.selectFrom('application').select(['id', 'slug', 'title', 'version', 'live']).execute()))
  router.post('/api/admin/apps', async c => {
    const { template, ...input } = appData.extend({ template: z.enum(['task-manager', 'blank']).default('task-manager') }).parse(await c.req.json())
    const id = randomUUID()
    await db.insertInto('application').values({ ...input, id, draft: JSON.stringify({ ...(template === 'task-manager' ? taskTemplate() : {
      version: 1, screens: [{ path: '/', title: 'Home', nodes: [] }], shared: [], state: [], collections: [], queries: {}, actions: {}
    } as const), visibility: 'public' }), live: null, version: 1 }).execute()
    return c.json({ id }, 201)
  })
  router.get('/api/admin/apps/:id', async c => {
    const app = await byId(c.req.param('id'))
    return app ? c.json(app) : c.notFound()
  })
  router.delete('/api/admin/apps/:id', async c => {
    const id = c.req.param('id')
    const { version } = z.object({ version: validVersion }).parse(await c.req.json())
    const result = await db.deleteFrom('application').where('id', '=', id).where('version', '=', version).executeTakeFirst()
    if (result.numDeletedRows) return c.json({ ok: true })
    return await byId(id) ? c.json({ error: 'App has changed. Reload before deleting.' }, 409) : c.json({ ok: true })
  })
  router.put('/api/admin/apps/:id', async c => {
    const id = c.req.param('id')
    const { version, publish, document } = z.object({
      version: validVersion, publish: z.boolean(), document: applicationSchema
    }).parse(await c.req.json())
    const json = JSON.stringify(document)
    if (Buffer.byteLength(json) > 55_000) return c.json({ error: 'Application document exceeds 55 KB.' }, 413)
    if (publish && document.screens.some(screen => screen.blueprint)) {
      const { marketplaceBlocks, blueprintIntegrations } = await ctx.blocks()
      for (const screen of document.screens) {
        if (!screen.blueprint) continue
        const issues = blueprintIssues(screen.blueprint, blueprintCatalog(screen, document.state, marketplaceBlocks, blueprintIntegrations))
        if (issues.length) return c.json({ error: `Blueprint on ${screen.title}: ${issues.join(' ')}` }, 422)
      }
    }
    if (publish && document.collections.length) {
      try {
        const migrated = await pg(async database => {
          const result = await new Migrator({
            db: database, provider: migrations, migrationTableName: 'brg_app_migration', migrationLockTableName: 'brg_app_migration_lock'
          }).migrateToLatest()
          if (result.error) throw result.error
          return true
        })
        if (!migrated) return c.json({ error: 'Connect PostgreSQL in Studio → Database before publishing collections.' }, 422)
      } catch { return c.json({ error: 'Could not prepare the app collections database.' }, 503) }
    }
    const saved = ctx.d1 ? await saveD1(ctx.d1, id, version, json, publish) : await db.transaction().execute(async tx => {
      const result = await tx.updateTable('application').set({
        draft: json, version: version + 1, ...(publish ? { live: json } : {})
      }).where('id', '=', id).where('version', '=', version).executeTakeFirst()
      if (!result.numUpdatedRows) return false
      if (publish) await tx.insertInto('app_revision').values({ appId: id, version: version + 1, document: json }).execute()
      return true
    })
    return saved ? c.json({ version: version + 1 }) : c.json({ error: 'App has changed. Reload before saving.' }, 409)
  })
  router.get('/api/admin/apps/:id/releases', async c => c.json(await db.selectFrom('app_revision').select('version')
    .where('appId', '=', c.req.param('id')).orderBy('version', 'desc').limit(30).execute()))
  router.post('/api/admin/apps/:id/restore', async c => {
    const { version, release } = z.object({ version: validVersion, release: validVersion }).parse(await c.req.json())
    const id = c.req.param('id')
    const snapshot = await db.selectFrom('app_revision').select('document').where('appId', '=', id).where('version', '=', release).executeTakeFirst()
    if (!snapshot) return c.notFound()
    const result = await db.updateTable('application').set({ live: snapshot.document, version: version + 1 })
      .where('id', '=', id).where('version', '=', version).executeTakeFirst()
    return result.numUpdatedRows ? c.json({ version: version + 1 }) : c.json({ error: 'Reload before restoring.' }, 409)
  })
  router.post('/api/admin/apps/:id/invites', async c => {
    const app = await byId(c.req.param('id'))
    if (!app) return c.notFound()
    const { email, role: memberRole } = z.object({ email: z.email().max(254), role }).parse(await c.req.json())
    const token = randomBytes(32).toString('hex')
    await db.insertInto('app_invite').values({
      appId: app.id, tokenHash: hash(token), email: email.toLowerCase(), role: memberRole,
      expiresAt: new Date(Date.now() + 48 * 3600_000).toISOString()
    }).execute()
    return c.json({ url: `/apps/${app.slug}/?invite=${token}` }, 201)
  })
  router.post('/api/apps/:slug/invite', async c => {
    const { token, name, password } = z.object({
      token: z.string().regex(/^[a-f0-9]{64}$/),
      name: z.string().trim().min(1).max(120).optional(),
      password: z.string().min(12).max(128).optional()
    }).parse(await c.req.json())
    const tokenHash = hash(token)
    const invite = await db.selectFrom('app_invite').innerJoin('application', 'application.id', 'app_invite.appId')
      .selectAll('app_invite').where('tokenHash', '=', tokenHash).where('application.slug', '=', c.req.param('slug'))
      .where('expiresAt', '>', new Date().toISOString()).executeTakeFirst()
    if (!invite) return c.json({ error: 'Invite is invalid or expired.' }, 404)
    const user = await ctx.session(invite.appId, c.req.param('slug'), c.req.raw.headers)
    if (user && user.email.toLowerCase() !== invite.email) return c.json({ error: 'Sign in with the invited email.' }, 403)
    if (!user && await db.selectFrom('user').select('id').where('email', '=', invite.email).executeTakeFirst())
      return c.json({ error: 'Sign in with your existing account to accept this invite.', email: invite.email }, 409)
    if (!user && (!name || !password)) return c.json({ email: invite.email, needsAccount: true })
    const userId = user?.id ?? randomUUID()
    const credential = !user && password ? await hashPassword(password) : undefined
    const accepted = ctx.d1 ? await acceptD1(ctx.d1, tokenHash, invite, userId, credential && name ? { name, credential } : undefined)
      : await db.transaction().execute(async tx => {
      const used = await tx.deleteFrom('app_invite').where('tokenHash', '=', tokenHash).where('expiresAt', '>', new Date().toISOString()).executeTakeFirst()
      if (!used.numDeletedRows) return false
      if (credential && name) {
        const timestamp = ctx.sqlite ? new Date().toISOString() : new Date()
        await tx.insertInto('user').values({ id: userId, name, email: invite.email, emailVerified: ctx.sqlite ? 0 : false,
          createdAt: timestamp, updatedAt: timestamp }).execute()
        await tx.insertInto('account').values({ id: randomUUID(), accountId: userId, providerId: 'credential',
          userId, password: credential, createdAt: timestamp, updatedAt: timestamp }).execute()
      }
      const member = await tx.selectFrom('app_member').select('role').where('appId', '=', invite.appId).where('userId', '=', userId).executeTakeFirst()
      if (!member) await tx.insertInto('app_member').values({ appId: invite.appId, userId, role: invite.role }).execute()
      return true
    })
    return accepted ? c.json({ email: invite.email, accepted: true }) : c.json({ error: 'Invite already used.' }, 409)
  })
  router.post('/api/apps/:slug/auth/sign-in/email', async c => {
    const app = await bySlug(c.req.param('slug'))
    if (!app?.live) return c.notFound()
    // Better Auth validates passwords and limits attempts. The app still checks
    // membership on every protected request, including after a successful login.
    return ctx.auth(app.id, app.slug, c.req.raw)
  })
  router.post('/api/apps/:slug/auth/sign-out', async c => {
    const app = await bySlug(c.req.param('slug'))
    if (!app?.live) return c.notFound()
    return ctx.auth(app.id, app.slug, c.req.raw)
  })
  router.get('/api/apps/:slug', async c => {
    const current = await access(c.req.param('slug'), c.req.raw.headers)
    if (current.error === 401 || current.error === 403) {
      const app = await bySlug(c.req.param('slug'))
      if (!app?.live) return c.notFound()
      const document = applicationSchema.parse(JSON.parse(app.live))
      const block = authBlock(document)
      const blocks = await ctx.blocks()
      if (block && current.error === 401) {
        const installed = blocks.marketplaceBlocks.some(pack => releasePath(pack) === simpleAuthRelease)
        return c.json({ error: 'Sign in to this app.',
          ...(installed && { signIn: simpleAuthSettings.parse(block.props) }) }, 401)
      }
      if (!block && document.visibility !== 'members' && !c.req.query('signin')) {
        return c.json({ title: app.title, document, user: null, role: 'guest', members: [], ...blocks })
      }
    }
    if (current.error) return c.json({ error: 'Application access unavailable.' }, current.error)
    const { app, user, document } = current
    const members = await db.selectFrom('app_member').innerJoin('user', 'user.id', 'app_member.userId')
      .select(['user.id', 'user.name']).where('appId', '=', app.id).execute()
    const owner = await ctx.owner()
    if (owner && !members.some(member => member.id === owner)) {
      const record = await db.selectFrom('user').select(['id', 'name']).where('id', '=', owner).executeTakeFirst()
      if (record) members.push(record)
    }
    return c.json({ title: app.title, document, user, role: current.role, members, ...await ctx.blocks() })
  })
  router.get('/api/apps/:slug/query/:query', async c => {
    const current = await access(c.req.param('slug'), c.req.raw.headers)
    if (current.error) return c.json({ error: 'Application access unavailable.' }, current.error)
    const queryId = c.req.param('query')
    const query = Object.hasOwn(current.document.queries, queryId) ? current.document.queries[queryId] : undefined
    if (!query) return c.notFound()
    const { filter, page } = z.object({ filter: z.string().max(80).optional(), page: z.coerce.number().int().min(1).max(1000).default(1) }).parse(c.req.query())
    const rows = await pg(database => {
      let selection = database.selectFrom('brg_app_record').select(['id', 'data as values', 'version'])
        .where('appId', '=', current.app.id).where('collection', '=', query.collection)
      if (current.role === 'member') selection = selection.where(sql<string>`data ->> 'assignee'`, '=', current.user.id)
      if (filter && query.filter) selection = selection.where(sql<string>`data ->> ${query.filter}`, '=', filter)
      if (query.sort) selection = selection.orderBy(sql<string>`data ->> ${query.sort}`, query.descending ? 'desc' : 'asc')
      return selection.orderBy('id').offset((page - 1) * 25).limit(26).execute()
    })
    return rows ? c.json({ rows: rows.slice(0, 25), more: rows.length > 25 }) : c.json({ error: 'Database unavailable.' }, 503)
  })
  router.get('/api/apps/:slug/records/:collection/:id', async c => {
    const current = await access(c.req.param('slug'), c.req.raw.headers)
    if (current.error) return c.json({ error: 'Application access unavailable.' }, current.error)
    const { collection, id } = c.req.param()
    if (!current.document.collections.some(item => item.id === collection) || !z.uuid().safeParse(id).success) return c.notFound()
    const row = await pg(database => {
      let query = database.selectFrom('brg_app_record').select(['id', 'data as values', 'version'])
        .where('id', '=', id).where('appId', '=', current.app.id).where('collection', '=', collection)
      if (current.role === 'member') query = query.where(sql<string>`data ->> 'assignee'`, '=', current.user.id)
      return query.executeTakeFirst()
    })
    return row ? c.json(row) : c.notFound()
  })
  router.post('/api/apps/:slug/blueprint', async c => {
    const current = await access(c.req.param('slug'), c.req.raw.headers)
    if (current.error) return c.json({ error: 'Application access unavailable.' }, current.error)
    if (current.role !== 'manager') return c.json({ error: 'Manager access required.' }, 403)
    const payload = z.object({ screen: z.string().max(160), node: z.string().max(160), values: z.unknown() })
      .safeParse(await c.req.json().catch(() => undefined))
    if (!payload.success) return c.json({ error: 'Invalid Blueprint request.' }, 400)
    const screen = current.document.screens.find(screen => screen.path === payload.data.screen)
    const node = screen?.blueprint?.nodes.find(node => node.id === payload.data.node)
    if (node?.kind !== 'integration' || !screen?.blueprint?.edges.some(edge =>
      edge.kind === 'execution' && edge.to.node === node.id && edge.to.pin === 'run')) return c.notFound()
    const { blueprintIntegrations } = await ctx.blocks()
    const operation = blueprintIntegrations?.find(release => releasePath(release) === node.release)?.actions
    if (!operation || !Object.hasOwn(operation, node.operation) || !ctx.marketplaceAction) {
      return c.json({ error: 'Integration unavailable.' }, 503)
    }
    const values = parseBlueprintValues(payload.data.values, operation[node.operation].input)
    if (!values) return c.json({ error: 'Invalid integration input.' }, 422)
    try {
      const result = await ctx.marketplaceAction(node.release, node.operation, values)
      const checked = parseBlueprintValues(result, operation[node.operation].output)
      if (checked) return c.json(checked)
    } catch {
      return c.json({ error: 'The integration failed.' }, 502)
    }
    return c.json({ error: 'The integration returned invalid data.' }, 502)
  })
  router.post('/api/apps/:slug/actions/:action/:step', async c => {
    const current = await access(c.req.param('slug'), c.req.raw.headers)
    if (current.error) return c.json({ error: 'Application access unavailable.' }, current.error)
    const { action, step } = c.req.param()
    const operation = Object.hasOwn(current.document.actions, action) && /^\d+$/.test(step)
      ? current.document.actions[action].steps[Number(step)] : undefined
    if (!operation) return c.notFound()
    const body = await c.req.json()
    if (operation.kind === 'marketplace') {
      if (current.role !== 'manager') return c.json({ error: 'Manager access required.' }, 403)
      const values = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).parse(body)
      if (!ctx.marketplaceAction) return c.json({ error: 'Marketplace actions are unavailable.' }, 503)
      const inputs = Object.fromEntries(Object.entries(operation.inputs).map(([field, source]) =>
        [field, Object.hasOwn(values, source) ? values[source] : undefined]))
      try { return c.json(await ctx.marketplaceAction(operation.release, operation.operation, inputs)) }
      catch { return c.json({ error: 'The Marketplace action failed. Check the installed release, field mapping, and endpoint.' }, 502) }
    }
    if (operation.kind === 'plugin') return c.json({ error: 'Replace this action with a Marketplace integration.' }, 410)
    if (!('collection' in operation)) return c.notFound()
    const collection = current.document.collections.find(item => item.id === operation.collection)!
    const payload = z.object({ values: z.unknown().optional(), id: z.uuid().optional(), version: validVersion.optional() }).parse(body)
    if (current.role === 'member' && operation.kind !== 'updateRecord') return c.json({ error: 'Manager access required.' }, 403)
    const result = await pg(async database => {
      const appId = current.app.id
      if (operation.kind === 'createRecord') {
        const data = valuesFor(collection, payload.values)
        await validateAssignee(data.assignee, appId)
        await database.insertInto('brg_app_record').values({ id: randomUUID(), appId, collection: collection.id, data, version: 1 }).execute()
        return true
      }
      if (!payload.id || !payload.version) return false
      const scope = { id: payload.id, version: payload.version }
      if (operation.kind === 'deleteRecord') {
        const result = await database.deleteFrom('brg_app_record').where('appId', '=', appId).where('collection', '=', collection.id)
          .where('id', '=', scope.id).where('version', '=', scope.version).executeTakeFirst()
        return !!result.numDeletedRows
      }
      let existing = database.selectFrom('brg_app_record').select('data').where('appId', '=', appId).where('collection', '=', collection.id)
        .where('id', '=', scope.id).where('version', '=', scope.version)
      if (current.role === 'member') existing = existing.where(sql<string>`data ->> 'assignee'`, '=', current.user.id)
      const row = await existing.executeTakeFirst()
      if (!row) return false
      const data = current.role === 'member'
        ? valuesFor(collection, { ...row.data, ...z.strictObject({ status: z.string() }).parse(payload.values) })
        : valuesFor(collection, payload.values)
      await validateAssignee(data.assignee, appId)
      const result = await database.updateTable('brg_app_record').set({ data, version: scope.version + 1 })
        .where('appId', '=', appId).where('collection', '=', collection.id).where('id', '=', scope.id)
        .where('version', '=', scope.version).executeTakeFirst()
      return !!result.numUpdatedRows
    })
    if (result === undefined) return c.json({ error: 'Database unavailable.' }, 503)
    return result ? c.json({ ok: true }) : c.json({ error: 'Record changed or is unavailable.' }, 409)
  })
  async function validateAssignee(value: Scalar | undefined, appId: string) {
    if (!value || typeof value !== 'string' || value === await ctx.owner()) return
    const member = await db.selectFrom('app_member').select('userId').where('appId', '=', appId).where('userId', '=', value).executeTakeFirst()
    if (!member) throw new z.ZodError([{ code: 'custom', path: ['assignee'], message: 'Assignee must be an app member.' }])
  }

  return router
}
