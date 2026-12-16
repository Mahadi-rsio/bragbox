import { applications } from './applications'
import { media } from './media'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { betterAuth } from 'better-auth'
import { hashPassword } from 'better-auth/crypto'
import { getMigrations } from 'better-auth/db/migration'
import { Hono } from 'hono'
import { sql } from 'kysely'
import { secureHeaders } from 'hono/secure-headers'
import { bodyLimit } from 'hono/body-limit'
import { renderToReadableStream } from 'react-dom/server'
import { z, ZodError } from 'zod'
import { connect, migrate, postgresDatabase } from '../../../packages/database/src/index'
import { connectionEncryption, connectionInput, testConnection } from './plugin-connection'
import { visitorPluginIds, visitorStorage } from '../../../plugins/visitor-forms/server'
import { contactStorage } from '../../../plugins/contact-form/server'
import { loadServerPlugin, migrateServerPlugin, installedEnvelope } from './server-plugin'
import { downloadPlugin, registryCatalog, registryConfigured } from './plugin-registry'
import { coreReleaseId, remotePluginId, type RemotePackage, availableBlocks, documentSchema, makeBlock, pluginCatalog, Layout, RenderBlock } from '../../../packages/sdk/src/index'

const port = Number(process.env.PORT ?? 3000)
const flyApp = process.env.FLY_APP_NAME
const defaultSiteUrl = flyApp ? `https://${flyApp}.fly.dev` : `http://localhost:${port}`
const baseURL = new URL(process.env.SITE_URL ?? defaultSiteUrl)
const secret = process.env.BETTER_AUTH_SECRET
const bootstrap = process.env.BOOTSTRAP_SECRET
if (!secret || secret.length < 32 || (bootstrap && bootstrap.length < 24)) {
  throw new Error('Configure BETTER_AUTH_SECRET (32+ characters) and a BOOTSTRAP_SECRET (24+ characters) for setup.')
}
const { db, type } = connect(process.env.DATABASE_URL, process.env.SQLITE_FILE ?? 'data/novacms.sqlite')
await migrate(db)
const authOptions = { database: { db, type }, secret, baseURL: baseURL.origin, telemetry: { enabled: false }, emailAndPassword: { enabled: true } }
await (await getMigrations(authOptions)).runMigrations()
const auth = betterAuth(authOptions)
const encryption = connectionEncryption(secret)

const themes = z.enum(['default', 'minimal'])
const installationInput = z.object({
  token: z.string().max(256), name: z.string().trim().min(1).max(120),
  description: z.string().max(500), email: z.email(), password: z.string().min(12).max(128),
  theme: themes, demo: z.boolean()
})
const draftInput = z.object({
  title: z.string().trim().min(1).max(180),
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(180),
  document: documentSchema
})
const byId = (id: string) => db.selectFrom('content').selectAll().where('id', '=', id)
const siteSettings = () => db.selectFrom('site').selectAll().where('id', '=', 'site').executeTakeFirst()
const enabledPlugins = async () => (await db.selectFrom('plugin').select('id').where('active', '=', 1).where('id', '!=', coreReleaseId).execute()).map(plugin => plugin.id)
async function activePackages() {
  const rows = await db.selectFrom('plugin').select('package').where('active', '=', 1).where('package', 'is not', null).execute()
  return rows.map(row => JSON.parse(row.package!) as RemotePackage)
}
async function syncBundledPackages() {
  if (!registryConfigured) return
  const catalog = await registryCatalog()
  const rows = await db.selectFrom('plugin').select(['id', 'package']).execute()
  const syncing = [coreReleaseId, ...rows.filter(row => !row.package && !remotePluginId.safeParse(row.id).success).map(row => row.id)]
  const results = await Promise.allSettled(syncing.map(async id => {
    const previous = rows.find(row => row.id === id)
    const current = previous?.package ? JSON.parse(previous.package) as RemotePackage : undefined
    const release = catalog.find(item => item.id === id)
    if (!release || current?.version === release.version) return
    const releasePackage = await downloadPlugin(id, catalog)
    const pkg = releasePackage?.pkg
    if (!pkg || pkg.format !== 2) return
    const values = { package: JSON.stringify(pkg) }
    if (previous) {
      let update = db.updateTable('plugin').set(values).where('id', '=', id)
      update = previous.package === null ? update.where('package', 'is', null) : update.where('package', '=', previous.package)
      await update.execute()
    } else {
      await db.insertInto('plugin').values({ id, active: 1, ...values }).execute()
    }
  }))
  if (results.some(result => result.status === 'rejected')) console.warn('Some R2 block packages could not be synchronized.')
}
const storedConnection = () => db.selectFrom('plugin_connection').select('credentials').where('id', '=', 'postgres').executeTakeFirst()
async function withStorage<S extends { close: () => Promise<void> }, T>(connect: (url: string) => S, action: (storage: S) => Promise<T>) {
  const connection = await storedConnection()
  if (!connection) throw new Error('Missing plugin database connection.')
  const storage = connect(encryption.open(connection.credentials))
  try { return await action(storage) }
  finally { await storage.close() }
}
const formEndpoints = new Set(['/api/contact-form/submit', ...visitorPluginIds.map(id => `/api/${id}/submit`)])
const now = () => new Date().toISOString()
const equal = (left: string, right: string) => {
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  return a.length === b.length && timingSafeEqual(a, b)
}
function conflict(error: unknown) {
  const code = (error as { code?: string }).code
  return code === '23505' || code === 'ER_DUP_ENTRY' ||
    (code === 'ERR_SQLITE_ERROR' && /UNIQUE constraint failed/.test(String(error)))
}

const app = new Hono()
app.use('*', secureHeaders({ referrerPolicy: 'strict-origin-when-cross-origin' }))
app.use('/api/*', async (c, next) => { c.header('Cache-Control', 'no-store'); await next() })
const isUpload = (path: string, method: string) => path === '/api/admin/media' && method === 'POST'
app.use('/api/*', (c, next) => bodyLimit({
  maxSize: isUpload(c.req.path, c.req.method) ? 8 * 1024 * 1024 : 64_000
})(c, next))
app.use('/api/*', async (c, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
    const origin = c.req.header('Origin')
    const extensionForm = /^\/api\/extensions\/r2-[a-z0-9-]+\/submit$/.test(c.req.path)
    const expectedType = isUpload(c.req.path, c.req.method) ? 'application/octet-stream' : (formEndpoints.has(c.req.path) || extensionForm) ? 'application/x-www-form-urlencoded' : 'application/json'
    const type = c.req.header('Content-Type')?.split(';', 1)[0]?.trim()
    if (origin !== baseURL.origin || type !== expectedType) {
      return c.json({ error: 'Request origin or content type is invalid.' }, 403)
    }
  }
  await next()
})
app.onError((error, c) => {
  if (error instanceof ZodError) return c.json({ error: error.issues[0]?.message ?? 'Invalid input' }, 400)
  if (error instanceof SyntaxError) return c.json({ error: 'Invalid request body.' }, 400)
  if (conflict(error)) return c.json({ error: 'This address is already in use.' }, 409)
  console.error(error)
  return c.json({ error: 'The server could not complete the request.' }, 500)
})

app.get('/api/status', async c => c.json({ installed: !!await siteSettings() }))
app.post('/api/install', async c => {
  if (await siteSettings()) return c.notFound()
  const data = installationInput.parse(await c.req.json())
  if (!bootstrap || !equal(data.token, bootstrap)) return c.json({ error: 'Invalid setup key.' }, 403)
  const owner = randomUUID()
  const password = await hashPassword(data.password)
  const timestamp = type === 'sqlite' ? now() : new Date()
  const definitions = data.demo ? availableBlocks([], await activePackages()) : undefined
  try {
    await db.transaction().execute(async tx => {
      await tx.insertInto('installation').values({ id: 'site' }).execute()
      await tx.insertInto('user').values({ id: owner, email: data.email.toLowerCase(), name: 'Administrator',
        emailVerified: type === 'sqlite' ? 0 : false, createdAt: timestamp, updatedAt: timestamp }).execute()
      await tx.insertInto('account').values({ id: randomUUID(), accountId: owner, providerId: 'credential',
        userId: owner, password, createdAt: timestamp, updatedAt: timestamp }).execute()
      await tx.insertInto('site').values({ id: 'site', name: data.name, description: data.description, theme: data.theme, owner }).execute()
      if (data.demo) {
        const doc = JSON.stringify({ schemaVersion: 1, blocks: [makeBlock('core/hero', definitions), makeBlock('core/paragraph', definitions)] })
        await tx.insertInto('content').values({ id: randomUUID(), kind: 'page', title: 'Home', slug: 'home', blocks: doc, version: 1, updated: now(), liveSlug: 'home', liveTitle: 'Home', liveBlocks: doc }).execute()
      }
    })
  } catch (error) {
    if (conflict(error)) return c.json({ error: 'Installation is already claimed.' }, 409)
    throw error
  }
  return c.json({ installed: true }, 201)
})

const authPaths = new Set(['/api/auth/sign-in/email', '/api/auth/sign-out', '/api/auth/get-session'])
app.on(['GET', 'POST'], '/api/auth/*', async c => {
  if (!authPaths.has(c.req.path) || !await siteSettings()) return c.notFound()
  return auth.handler(c.req.raw)
})
app.use('/api/admin/*', async (c, next) => {
  const site = await siteSettings()
  const session = await auth.api.getSession({ headers: c.req.raw.headers })
  if (!site || !session || site.owner !== session.user.id) return c.json({ error: 'Sign in as the site administrator.' }, 401)
  await next()
})
app.route('/', media)
app.route('/', applications({
  db, sqlite: type === 'sqlite',
  blocks: async () => ({ activePlugins: await enabledPlugins(), remotePackages: await activePackages() }),
  owner: async () => (await siteSettings())?.owner,
  session: async headers => {
    const user = (await auth.api.getSession({ headers }))?.user
    return user && { id: user.id, email: user.email, name: user.name }
  },
  connection: async () => {
    const record = await storedConnection()
    if (record) return encryption.open(record.credentials)
    const databaseUrl = process.env.DATABASE_URL
    return databaseUrl && /^postgres(?:ql)?:/.test(databaseUrl) ? databaseUrl : undefined
  },
  plugin: async (id, operation, appId, user, input) => {
    const row = await db.selectFrom('plugin').select('executable').where('id', '=', id).where('active', '=', 1).executeTakeFirst()
    if (!row?.executable) throw new Error('App plugin is unavailable')
    const packageModule = await loadServerPlugin(installedEnvelope.parse(JSON.parse(row.executable)))
    const actions = packageModule.loaded.appActions
    const declared = packageModule.payload.appOperations
    if (packageModule.payload.id !== id || !actions || !Object.hasOwn(actions, operation) || !declared || !Object.hasOwn(declared, operation))
      throw new Error('App plugin operation is unavailable')
    const schema = (fields: Record<string, 'string' | 'number' | 'boolean'>) => z.strictObject(Object.fromEntries(
      Object.entries(fields).map(([name, field]) => [name, field === 'string' ? z.string().max(8000) : field === 'number' ? z.number() : z.boolean()])
    ))
    const contract = declared[operation]
    const result = await actions[operation]({ appId, user, input: schema(contract.input).parse(input) })
    return schema(contract.output).parse(result)
  }
}))
app.get('/api/admin/dashboard', async c => {
  const entries = await db.selectFrom('content').select(['id', 'kind', 'title', 'slug', 'updated', 'liveSlug']).orderBy('updated', 'desc').execute()
  const site = await siteSettings()
  return c.json({ entries, activePlugins: await enabledPlugins(), remotePackages: await activePackages(), site: { name: site?.name, description: site?.description, theme: site?.theme } })
})
app.get('/api/admin/plugins', async c => {
  const installed = await db.selectFrom('plugin').selectAll().execute()
  const releases = await registryCatalog().catch(() => [])
  const bundled = pluginCatalog.map(({ id, name, version, description, requiresPostgres, block }) => {
    const record = installed.find(plugin => plugin.id === id)
    const release = record?.package ? JSON.parse(record.package) as RemotePackage : releases.find(item => item.id === id)
    return { id, name: release?.name ?? name, version: release?.version ?? version, description: release?.description ?? description,
      requiresPostgres, block: block.label, installed: !!record, active: record?.active === 1, source: release ? 'R2' : undefined }
  })
  const remote = new Map(releases.filter(item => remotePluginId.safeParse(item.id).success).map(release => [release.id, {
    id: release.id, name: release.name, version: release.version, description: release.description,
    block: release.name, installed: false, active: false, source: 'R2', requiresPostgres: !!release.server, server: !!release.server
  }]))
  for (const row of installed) {
    if (!row.package || !remotePluginId.safeParse(row.id).success) continue
    const { id, name, version, description, format } = JSON.parse(row.package) as RemotePackage
    remote.set(id, { id, name, version, description, block: name, installed: true, active: row.active === 1, source: 'R2',
      requiresPostgres: format === 3, server: format === 3 })
  }
  return c.json([...bundled, ...remote.values()])
})
app.put('/api/admin/plugins/:id', async c => {
  const id = c.req.param('id')
  const plugin = pluginCatalog.find(plugin => plugin.id === id)
  const remote = remotePluginId.safeParse(id).success
  if (!plugin && !remote) return c.json({ error: 'Plugin not found.' }, 404)
  const { action } = z.object({ action: z.enum(['install', 'enable', 'disable', 'uninstall']) }).parse(await c.req.json())
  let serialized: string | null = null
  let executable: string | null = null
  if (action === 'install' && (remote || registryConfigured)) {
    if (await db.selectFrom('plugin').select('id').where('id', '=', id).executeTakeFirst()) return c.json({ ok: true })
    try {
      const release = await downloadPlugin(id)
      if (!release) return c.json({ error: 'Plugin not found in the R2 catalog.' }, 404)
      serialized = JSON.stringify(release.pkg)
      if (release.envelope) executable = JSON.stringify(release.envelope)
    } catch { return c.json({ error: 'The R2 package could not be downloaded or verified.' }, 502) }
  }
  if (plugin?.requiresPostgres && (action === 'install' || action === 'enable')) {
    if (!await storedConnection()) return c.json({ error: `Add a PostgreSQL connection in Database before installing ${plugin.name}.` }, 409)
    const visitorId = visitorPluginIds.find(value => value === id)
    const connect = visitorId ? (url: string) => visitorStorage(url, visitorId) : contactStorage
    try { await withStorage<{ migrate: () => Promise<void>; close: () => Promise<void> }, void>(connect, storage => storage.migrate()) }
    catch { return c.json({ error: `${plugin.name} migrations failed. Check PostgreSQL connectivity and permission to create tables and indexes.` }, 503) }
  }
  if (action === 'enable' && remote) {
    const installed = await db.selectFrom('plugin').select('executable').where('id', '=', id).executeTakeFirst()
    executable = installed?.executable ?? null
  }
  if (executable) {
    const connection = await storedConnection()
    if (!connection) return c.json({ error: 'Connect PostgreSQL before activating this server plugin.' }, 409)
    try {
      const plugin = await loadServerPlugin(installedEnvelope.parse(JSON.parse(executable)))
      if (plugin.payload.id !== id) return c.json({ error: 'Plugin identity mismatch.' }, 422)
      const database = postgresDatabase<never>(encryption.open(connection.credentials))
      try { await migrateServerPlugin(database, plugin) }
      finally { await database.destroy() }
    } catch {
      return c.json({ error: 'Server plugin verification or migration failed.' }, 502)
    }
  }
  if (action === 'install') {
    try { await db.insertInto('plugin').values({ id, active: 1, package: serialized, executable }).execute() }
    catch (error) { if (!conflict(error)) throw error }
  } else if (action === 'uninstall') {
    await db.deleteFrom('plugin').where('id', '=', id).execute()
  } else {
    const result = await db.updateTable('plugin').set({ active: action === 'enable' ? 1 : 0 }).where('id', '=', id).executeTakeFirst()
    if (!result.numUpdatedRows && !await db.selectFrom('plugin').select('id').where('id', '=', id).executeTakeFirst()) return c.json({ error: 'Install the plugin first.' }, 409)
  }
  return c.json({ ok: true })
})
app.get('/api/admin/database', async c => {
  if (type !== 'postgres') return c.json({ engine: type, postgres: false })
  try {
    await sql`select 1`.execute(db)
    return c.json({ engine: type, postgres: true, connected: true })
  } catch {
    return c.json({ error: 'Could not connect to the configured PostgreSQL database.' }, 503)
  }
})
app.get('/api/admin/plugin-connection', async c => c.json({ configured: !!await storedConnection() }))
app.post('/api/admin/plugin-connection/test', async c => {
  const body = await c.req.json()
  const saved = await storedConnection()
  try {
    const url = saved ? encryption.open(saved.credentials) : connectionInput.parse(body).url
    await testConnection(url)
    return c.json({ connected: true })
  } catch (error) {
    if (error instanceof ZodError) throw error
    return c.json({ error: 'PostgreSQL connection failed. Check the URL, credentials, network, and TLS settings.' }, 422)
  }
})
app.put('/api/admin/plugin-connection', async c => {
  if (await storedConnection()) return c.json({ error: 'A PostgreSQL connection is already saved.' }, 409)
  const { url } = connectionInput.parse(await c.req.json())
  try { await testConnection(url) }
  catch { return c.json({ error: 'PostgreSQL connection failed. Check the URL, credentials, network, and TLS settings.' }, 422) }
  try {
    await db.insertInto('plugin_connection').values({ id: 'postgres', credentials: encryption.seal(url) }).execute()
  } catch (error) {
    if (!conflict(error)) throw error
    return c.json({ error: 'A PostgreSQL connection is already saved.' }, 409)
  }
  return c.json({ configured: true })
})
app.get('/api/admin/contact-form/inbox', async c => {
  const site = await siteSettings()
  if (!site || !(await enabledPlugins()).includes('contact-form')) return c.json({ error: 'Enable Contact Form to open its inbox.' }, 409)
  try { return c.json(await withStorage(contactStorage, storage => storage.inbox(site.owner))) }
  catch { return c.json({ error: 'Could not load submissions from PostgreSQL.' }, 503) }
})
app.post('/api/contact-form/submit', async c => {
  const site = await siteSettings()
  if (!site || !(await enabledPlugins()).includes('contact-form')) return c.notFound()
  const input = z.object({
    name: z.string().trim().min(1).max(120),
    email: z.email().max(254),
    message: z.string().trim().min(1).max(4000),
    website: z.string().max(2000).optional()
  }).safeParse(await c.req.parseBody())
  if (!input.success) return c.text('Enter a valid name, email, and message.', 400)
  const { website, ...submission } = input.data
  if (!website) {
    try { await withStorage(contactStorage, storage => storage.save(site.owner, submission)) }
    catch { return c.text('The form could not be submitted. Try again shortly.', 503) }
  }
  return c.html('<!doctype html><html lang="en"><meta charset="utf-8"><title>Message sent</title><main><h1>Message sent</h1><p>Thanks for getting in touch.</p><p><a href="/">Return to the website</a></p></main></html>')
})
for (const plugin of visitorPluginIds) {
  const connect = (url: string) => visitorStorage(url, plugin)
  app.get(`/api/admin/${plugin}/inbox`, async c => {
    const site = await siteSettings()
    if (!site || !(await enabledPlugins()).includes(plugin)) return c.json({ error: 'Enable the plugin to view its submissions.' }, 409)
    try { return c.json(await withStorage(connect, storage => storage.inbox(site.owner))) }
    catch { return c.json({ error: 'Could not load submissions from PostgreSQL.' }, 503) }
  })
  app.post(`/api/${plugin}/submit`, async c => {
    const site = await siteSettings()
    if (!site || !(await enabledPlugins()).includes(plugin)) return c.notFound()
    const body = await c.req.parseBody()
    try {
      const accepted = await withStorage(connect, storage => storage.submit(site.owner, body))
      if (!accepted) return c.text('Check the form fields and try again.', 400)
    } catch { return c.text('The form could not be submitted. Try again shortly.', 503) }
    const title = plugin === 'newsletter-signup' ? 'Thanks for signing up' : 'Thanks for your feedback'
    return c.html(`<!doctype html><html lang="en"><meta charset="utf-8"><title>${title}</title><main><h1>${title}</h1><p><a href="/">Return to the website</a></p></main></html>`)
  })
}
for (const scope of ['public', 'admin'] as const) {
  const prefix = scope === 'admin' ? '/api/admin/extensions' : '/api/extensions'
  app.all(`${prefix}/:id/*`, async c => {
    const { id } = c.req.param()
    if (!remotePluginId.safeParse(id).success) return c.notFound()
    const row = await db.selectFrom('plugin').select('executable').where('id', '=', id).where('active', '=', 1).executeTakeFirst()
    if (!row?.executable) return c.notFound()
    const site = await siteSettings()
    const connection = await storedConnection()
    if (!site || !connection) return c.json({ error: 'Plugin database unavailable.' }, 503)
    try {
      const plugin = await loadServerPlugin(installedEnvelope.parse(JSON.parse(row.executable)))
      if (plugin.payload.id !== id) return c.notFound()
      const database = postgresDatabase<never>(encryption.open(connection.credentials))
      try {
        const publicRoutes = new Hono().basePath(`/api/extensions/${id}`)
        const adminRoutes = new Hono().basePath(`/api/admin/extensions/${id}`)
        plugin.loaded.register({ db: database, siteId: site.owner, publicRoutes, adminRoutes })
        return await (scope === 'admin' ? adminRoutes : publicRoutes).fetch(c.req.raw)
      } finally { await database.destroy() }
    } catch { return c.json({ error: 'Server plugin unavailable.' }, 503) }
  })
}
app.put('/api/admin/site', async c => {
  const input = z.object({ name: installationInput.shape.name, description: installationInput.shape.description, theme: themes }).parse(await c.req.json())
  await db.updateTable('site').set(input).where('id', '=', 'site').execute()
  return c.json({ ok: true })
})
app.post('/api/admin/content', async c => {
  const input = z.object({ kind: z.enum(['page', 'post']), title: draftInput.shape.title }).parse(await c.req.json())
  const id = randomUUID()
  const slug = (input.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 145).replace(/-$/, '') || input.kind) + '-' + id.slice(0, 8)
  const entry = { id, ...input, slug, blocks: JSON.stringify({ schemaVersion: 1, blocks: [] }), version: 1, updated: now(), liveSlug: null, liveTitle: null, liveBlocks: null }
  await db.insertInto('content').values(entry).execute()
  return c.json(entry, 201)
})
app.get('/api/admin/content/:id', async c => {
  const entry = await byId(c.req.param('id')).executeTakeFirst()
  return entry ? c.json(entry) : c.notFound()
})
app.put('/api/admin/content/:id', async c => {
  const input = draftInput.extend({ version: z.number().int().positive(), action: z.enum(['save', 'publish', 'unpublish']) }).parse(await c.req.json())
  const id = c.req.param('id')
  if (['admin', 'api', 'assets', 'blog', 'healthz', 'apps'].includes(input.slug)) return c.json({ error: 'Choose a different slug. This address is reserved.' }, 400)
  const blocks = JSON.stringify(input.document)
  if (Buffer.byteLength(blocks) > 55_000) return c.json({ error: 'This document exceeds the 55 KB limit.' }, 413)
  const version = input.version + 1
  const snapshot = { title: input.title, slug: input.slug, blocks, version, updated: now() }
  const publication = input.action === 'publish' ? { liveTitle: input.title, liveSlug: input.slug, liveBlocks: blocks }
    : input.action === 'unpublish' ? { liveTitle: null, liveSlug: null, liveBlocks: null } : {}
  const saved = await db.transaction().execute(async tx => {
    const { numUpdatedRows } = await tx.updateTable('content').set({ ...snapshot, ...publication }).where('id', '=', id).where('version', '=', input.version).executeTakeFirst()
    if (!numUpdatedRows) return false
    await tx.insertInto('revision').values({ contentId: id, ...snapshot }).execute()
    return true
  })
  return saved ? c.json({ version, ...publication }) : c.json({ error: 'This entry changed in another tab. Reload before saving again.' }, 409)
})
app.get('/api/admin/content/:id/revisions', async c => c.json(await db.selectFrom('revision').selectAll()
  .where('contentId', '=', c.req.param('id')).orderBy('version', 'desc').limit(30).execute()))
app.delete('/api/admin/content/:id', async c => {
  const { version } = z.object({ version: z.number().int().positive() }).parse(await c.req.json())
  const result = await db.deleteFrom('content').where('id', '=', c.req.param('id')).where('version', '=', version).executeTakeFirst()
  return result.numDeletedRows ? c.json({ ok: true }) : c.json({ error: 'Entry changed or was already deleted.' }, 409)
})

app.use('/site.css', serveStatic({ root: './dist/admin' }))
app.use('/assets/*', serveStatic({ root: './dist/admin' }))
app.get('/admin/*', async c => c.html(await readFile('dist/admin/index.html', 'utf8')))
app.get('/apps/:slug/*', async c => c.html(await readFile('dist/admin/index.html', 'utf8')))
app.get('/healthz', async c => { await siteSettings(); return c.json({ status: 'ok' }) })

app.get('*', async c => {
  if (c.req.path.startsWith('/api/')) return c.notFound()
  const site = await siteSettings()
  if (!site) return c.redirect('/admin')
  const path = c.req.path
  const archive = path === '/blog'
  const isPost = path.startsWith('/blog/')
  const slug = path === '/' ? 'home' : path.slice(isPost ? 6 : 1)
  const entry = archive ? undefined : await db.selectFrom('content').select(['liveTitle', 'liveBlocks'])
    .where('kind', '=', isPost ? 'post' : 'page').where('liveSlug', '=', slug).executeTakeFirst()
  const links = await db.selectFrom('content').select(['liveTitle', 'liveSlug']).where('kind', '=', archive ? 'post' : 'page')
    .where('liveSlug', 'is not', null).orderBy('liveTitle').limit(50).execute()
  const missing = !archive && !entry && path !== '/'
  const title = entry?.liveTitle ?? (archive ? 'Blog' : missing ? 'Page not found' : site.name)
  const document = entry?.liveBlocks ? documentSchema.parse(JSON.parse(entry.liveBlocks)) : undefined
  const definitions = document ? availableBlocks(await enabledPlugins(), await activePackages()) : undefined
  const stream = await renderToReadableStream(<html lang="en"><head><meta charSet="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>{title + " · " + site.name}</title><meta name="description" content={site.description} />
    <link rel="canonical" href={new URL(baseURL.origin + path).href} /><link rel="stylesheet" href="/site.css" /></head>
    <body className={`site ${site.theme}`}><header><a href="/">{site.name}</a><nav><a href="/blog">Blog</a>
      {!archive && links.filter(link => link.liveSlug !== 'home' && link.liveSlug !== 'blog').slice(0, 6).map(link => <a key={link.liveSlug} href={`/${link.liveSlug}`}>{link.liveTitle}</a>)}</nav></header>
      <main>{document ? <>{!document.blocks.some(block => block.type === 'core/hero') && <h1>{title}</h1>}<Layout document={document}>{document.blocks.map(block => {
        const content = <RenderBlock key={block.id} block={block} definitions={definitions} />
        if (!document.layout) return content
        if (!definitions?.some(item => item.name === block.type && item.version === block.version)) return null
        return <div key={block.id} className={block.wide ? "wide" : undefined}>{content}</div>
      })}</Layout></>
        : <><h1>{title}</h1>{archive ? <ul>{links.map(link => <li key={link.liveSlug}><a href={`/blog/${link.liveSlug}`}>{link.liveTitle}</a></li>)}</ul> : <p>{missing ? 'Check the address or return to the homepage.' : site.description}</p>}</>}</main>
      <footer>{site.name}</footer></body></html>, { signal: AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(5000)]) })
  return new Response(stream, { status: missing ? 404 : 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
})
await syncBundledPackages().catch(() => console.warn('R2 block catalog is unavailable. Using saved definitions.'))
serve({ fetch: app.fetch, port, hostname: '0.0.0.0' })
