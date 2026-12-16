import { readFile } from 'node:fs/promises'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { getMigrations } from 'better-auth/db/migration'
import { connect, migrate } from '../../../packages/database/src/index'
import { media } from './media'
import { createApp } from './app'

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

const { app } = createApp({ db, type, secret, bootstrap, baseURL, media })
app.use('/site.css', serveStatic({ root: './dist/admin' }))
app.use('/assets/*', serveStatic({ root: './dist/admin' }))
app.get('/admin/*', async c => c.html(await readFile('dist/admin/index.html', 'utf8')))
app.get('/apps/:slug/*', async c => c.html(await readFile('dist/admin/index.html', 'utf8')))
serve({ fetch: app.fetch, port, hostname: '0.0.0.0' })
