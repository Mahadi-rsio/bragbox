import { blockPack } from '../../../packages/sdk/src/marketplace'
import type { AppNode } from '../../../packages/sdk/src/application'
import type { MarketplaceStorage } from './marketplace-storage'
import { studioMarketplace, type MarketplaceService } from './marketplace'
import { applications } from './applications'
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { betterAuth } from 'better-auth'
import { hashPassword } from 'better-auth/crypto'
import { Hono } from 'hono'
import { sql, type Kysely } from 'kysely'
import type { D1Database } from '@cloudflare/workers-types'
import { statement } from './d1-batch'
import { secureHeaders } from 'hono/secure-headers'
import { bodyLimit } from 'hono/body-limit'
import { renderToReadableStream } from 'react-dom/server'
import { z, ZodError } from 'zod'
import type { Database } from '../../../packages/database/src/index'
import { PostgresChannelBindingUnavailable } from '../../../packages/database/src/postgres'
import { connectionEncryption, connectionInput, testConnection } from './plugin-connection'
import { documentSchema } from '../../../packages/sdk/src/index'

function postgresConnectionMessage(error: unknown) {
  if (error instanceof PostgresChannelBindingUnavailable) return error.message
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  if (code === '28P01' || code === '28000') return 'PostgreSQL rejected the username or password.'
  if (code === '3D000') return 'The PostgreSQL database in this URL does not exist.'
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'The PostgreSQL hostname could not be resolved.'
  if (code === 'ERR_TLS_CERT_ALTNAME_INVALID' || code === 'CERT_HAS_EXPIRED' ||
      code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' || code === 'SELF_SIGNED_CERT_IN_CHAIN')
    return 'PostgreSQL TLS verification failed. Check the hostname and the database certificate.'
  return 'PostgreSQL connection failed. Check the URL, credentials, network, and TLS settings.'
}

type AppOptions = {
  db: Kysely<Database>
  type: 'sqlite' | 'postgres' | 'mysql'
  secret: string
  bootstrap?: string
  baseURL: URL
  media: Hono
  d1?: D1Database
  marketplaceService?: MarketplaceService
  marketplaceOrigin?: string
  marketplaceKey?: string
  marketplaceStorage?: MarketplaceStorage
}

export function createApp({ db, type, secret, bootstrap, baseURL, media, d1, marketplaceOrigin, marketplaceKey, marketplaceService, marketplaceStorage }: AppOptions) {
  const auth = betterAuth({
    database: { db, type }, secret, baseURL: baseURL.origin, telemetry: { enabled: false },
    emailAndPassword: { enabled: true }
  })
  function applicationAuth(id: string, slug: string) {
    const path = `/api/apps/${slug}`
    return betterAuth({
      database: { db, type }, baseURL: baseURL.origin, basePath: path + '/auth',
      secret: createHmac('sha256', secret).update('application-session:' + id).digest('hex'),
      emailAndPassword: { enabled: true }, telemetry: { enabled: false },
      advanced: { cookiePrefix: 'bragbox-app', defaultCookieAttributes: { path } }
    })
  }
  const encryption = connectionEncryption(secret)

  const themes = z.enum(['default', 'minimal'])
  const installationInput = z.object({
    token: z.string().max(256), name: z.string().trim().min(1).max(120),
    description: z.string().max(500), email: z.email(), password: z.string().min(12).max(128),
    theme: themes
  })
  const draftInput = z.object({
    title: z.string().trim().min(1).max(180),
    slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(180),
    document: documentSchema
  })
  const byId = (id: string) => db.selectFrom('content').selectAll().where('id', '=', id)
  const siteSettings = () => db.selectFrom('site').selectAll().where('id', '=', 'site').executeTakeFirst()
  const storedConnection = () => db.selectFrom('plugin_connection').select('credentials').where('id', '=', 'postgres').executeTakeFirst()
  const now = () => new Date().toISOString()
  const equal = (left: string, right: string) => {
    const a = Buffer.from(left)
    const b = Buffer.from(right)
    return a.length === b.length && timingSafeEqual(a, b)
  }
  function conflict(error: unknown) {
    const code = (error as { code?: string }).code
    return code === '23505' || code === 'ER_DUP_ENTRY' ||
      (type === 'sqlite' && /UNIQUE constraint failed/.test(String(error)))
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
      const expectedType = isUpload(c.req.path, c.req.method) ? 'application/octet-stream' : 'application/json'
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
    try {
      const queries = (tx: Kysely<Database>) => [
        tx.insertInto('installation').values({ id: 'site' }),
        tx.insertInto('user').values({ id: owner, email: data.email.toLowerCase(), name: 'Administrator',
          emailVerified: type === 'sqlite' ? 0 : false, createdAt: timestamp, updatedAt: timestamp }),
        tx.insertInto('account').values({ id: randomUUID(), accountId: owner, providerId: 'credential',
          userId: owner, password, createdAt: timestamp, updatedAt: timestamp }),
        tx.insertInto('site').values({ id: 'site', name: data.name, description: data.description, theme: data.theme, owner })
      ]
      if (d1) await d1.batch(queries(db).map(query => statement(d1, query)))
      else await db.transaction().execute(async tx => {
        for (const query of queries(tx)) await query.execute()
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
  const marketplace = studioMarketplace(d1, marketplaceOrigin, marketplaceKey, secret, baseURL.origin,
    marketplaceService, marketplaceStorage, async (slug, id) => {
      const app = await db.selectFrom('application').select(['id', 'live']).where('slug', '=', slug).executeTakeFirst()
      if (!app?.live) return undefined
      const document = JSON.parse(app.live) as { shared: AppNode[]; screens: { nodes: AppNode[] }[] }
      const nodes = [...document.shared, ...document.screens.flatMap(screen => screen.nodes)]
      for (let index = 0; index < nodes.length; index++) {
        const node = nodes[index]
        if (node.id === id) return {
          app: app.id, type: node.type,
          title: typeof node.props.title === 'string' ? node.props.title : undefined,
          description: typeof node.props.description === 'string' ? node.props.description : undefined
        }
        if (node.slots) nodes.push(...node.slots.children, ...(node.slots.secondary ?? []))
      }
    })
  async function marketplaceCapabilities() {
    const active = await marketplace.installed(true)
    return {
      marketplaceBlocks: active.flatMap(release => {
        const pack = blockPack(release)
        return pack ? [pack] : []
      }),
      blueprintIntegrations: active.flatMap(release => {
        if (release.format !== 2) return []
        const { name, publisher, package: packageName, version, actions } = release
        return [{ name, publisher, package: packageName, version, actions }]
      })
    }
  }
  app.route('/', marketplace.routes)
  app.route('/', media)
  app.route('/', applications({
    db, d1, sqlite: type === 'sqlite',
    blocks: marketplaceCapabilities,
    owner: async () => (await siteSettings())?.owner,
    auth: (id, slug, request) => applicationAuth(id, slug).handler(request),
    session: async (id, slug, headers) => {
      const user = (await applicationAuth(id, slug).api.getSession({ headers }))?.user
      return user && { id: user.id, email: user.email, name: user.name }
    },
    connection: async () => {
      const record = await storedConnection()
      if (record) return encryption.open(record.credentials)
      const databaseUrl = process.env.DATABASE_URL
      return databaseUrl && /^postgres(?:ql)?:/.test(databaseUrl) ? databaseUrl : undefined
    },
    marketplaceAction: marketplace.dispatch,
  }))
  app.get('/api/admin/dashboard', async c => {
    const site = await siteSettings()
    return c.json({ ...await marketplaceCapabilities(), site: { name: site?.name, description: site?.description, theme: site?.theme } })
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
      const url = saved ? await encryption.open(saved.credentials) : connectionInput.parse(body).url
      await testConnection(url)
      return c.json({ connected: true })
    } catch (error) {
      if (error instanceof ZodError) throw error
      return c.json({ error: postgresConnectionMessage(error) }, 422)
    }
  })
  app.put('/api/admin/plugin-connection', async c => {
    if (await storedConnection()) return c.json({ error: 'A PostgreSQL connection is already saved.' }, 409)
    const { url } = connectionInput.parse(await c.req.json())
    try { await testConnection(url) }
    catch (error) { return c.json({ error: postgresConnectionMessage(error) }, 422) }
    try {
      await db.insertInto('plugin_connection').values({ id: 'postgres', credentials: await encryption.seal(url) }).execute()
    } catch (error) {
      if (!conflict(error)) throw error
      return c.json({ error: 'A PostgreSQL connection is already saved.' }, 409)
    }
    return c.json({ configured: true })
  })
  app.put('/api/admin/site', async c => {
    const input = z.object({ name: installationInput.shape.name, description: installationInput.shape.description, theme: themes }).parse(await c.req.json())
    await db.updateTable('site').set(input).where('id', '=', 'site').execute()
    return c.json({ ok: true })
  })
  if (!d1) {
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

  }
  app.get('/healthz', async c => { await siteSettings(); return c.json({ status: 'ok' }) })

  app.get('/', async c => {
    const site = await siteSettings()
    if (!site) return c.redirect('/admin')
    const stream = await renderToReadableStream(<html lang="en"><head><meta charSet="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{site.name}</title><meta name="description" content={site.description} />
      <link rel="canonical" href={baseURL.origin + '/'} /><link rel="stylesheet" href="/site.css" /></head>
      <body className={`site ${site.theme}`}><main><h1>{site.name}</h1><p>{site.description}</p></main></body>
    </html>, { signal: AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(5000)]) })
    return new Response(stream, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
  })

  return { app }
}
