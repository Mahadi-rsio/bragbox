import { readFile } from 'node:fs/promises'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { getMigrations } from 'better-auth/db/migration'
import { connect, migrate } from '../../../packages/database/src/index'
import { media } from './media'
import { createApp } from './app'
import { localMarketplace } from './local-marketplace'
import { connectionEncryption } from './plugin-connection'

const port = Number(process.env.PORT ?? 3000)
const flyApp = process.env.FLY_APP_NAME
const defaultSiteUrl = flyApp ? `https://${flyApp}.fly.dev` : `http://localhost:${port}`
const baseURL = new URL(process.env.SITE_URL ?? defaultSiteUrl)
const secret = process.env.BETTER_AUTH_SECRET
const bootstrap = process.env.BOOTSTRAP_SECRET
if (!secret || secret.length < 32 || (bootstrap && bootstrap.length < 24)) {
  throw new Error('Configure BETTER_AUTH_SECRET (32+ characters) and a BOOTSTRAP_SECRET (24+ characters) for setup.')
}
const sqliteFile = process.env.SQLITE_FILE ?? 'data/novacms.sqlite'
const { db, type } = connect(process.env.DATABASE_URL, sqliteFile)
await migrate(db)
const authOptions = { database: { db, type }, secret, baseURL: baseURL.origin, telemetry: { enabled: false }, emailAndPassword: { enabled: true } }
await (await getMigrations(authOptions)).runMigrations()

const marketplaceOrigin = process.env.MARKETPLACE_URL
const marketplaceKey = process.env.MARKETPLACE_PUBLIC_KEY
const marketplaceStorage = type === 'sqlite' && marketplaceOrigin && marketplaceKey
  ? localMarketplace(sqliteFile, process.env.MARKETPLACE_DATA_DIR ?? 'data/marketplace', async () => {
    const saved = await db.selectFrom('plugin_connection').select('credentials').where('id', '=', 'postgres').executeTakeFirst()
    return saved ? connectionEncryption(secret).open(saved.credentials) : undefined
  }, process.env.BRAGBOX_DISABLE_BACKEND_PLUGINS === '1')
  : undefined
const { app } = createApp({ db, type, secret, bootstrap, baseURL, media, marketplaceOrigin, marketplaceKey, marketplaceStorage })
app.use('/site.css', serveStatic({ root: './dist/admin' }))
app.use('/assets/*', serveStatic({ root: './dist/admin' }))
app.get('/admin/*', async c => c.html(await readFile('dist/admin/index.html', 'utf8')))
app.get('/apps/:slug/*', async c => c.html(await readFile('dist/admin/index.html', 'utf8')))
serve({ fetch: app.fetch, port, hostname: '0.0.0.0' })
