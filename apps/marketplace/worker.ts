import { catalogPage } from './catalog-page'
import { createHash, createPrivateKey, sign, timingSafeEqual } from 'node:crypto'
import type { D1Database, R2Bucket } from '@cloudflare/workers-types'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { marketplaceRelease, maxBundleBytes, packageName, releasePath, releaseVersion } from '../../packages/sdk/src/marketplace'

type Bindings = {
  CATALOG: D1Database
  PACKAGES: R2Bucket
  PUBLISHER_TOKEN_HASHES: string
  REVIEWER_TOKEN_HASH: string
  MARKETPLACE_SIGNING_KEY: string
  STUDIO_URL?: string
}
const app = new Hono<{ Bindings: Bindings }>()
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')
const objectKey = (release: string, digest: string) => `marketplace/${release}/${digest}.html`
const identity = z.object({ publisher: packageName, package: packageName, version: releaseVersion })
const authorized = (header: string | undefined, expected: unknown) => Boolean(
  typeof expected === 'string' && /^[a-f0-9]{64}$/.test(expected) && header?.startsWith('Bearer ') &&
  timingSafeEqual(Buffer.from(hash(header.slice(7)), 'hex'), Buffer.from(expected, 'hex'))
)

app.onError((error, c) => error instanceof z.ZodError || error instanceof SyntaxError
  ? c.json({ error: 'Invalid release request.' }, 400)
  : c.json({ error: 'Marketplace request failed.' }, 500))
app.get('/', async c => {
  const { results } = await c.env.CATALOG.prepare('SELECT manifest FROM releases WHERE envelope IS NOT NULL ORDER BY release LIMIT 300').all<{ manifest: string }>()
  const items = results.map(({ manifest }) => marketplaceRelease.parse(JSON.parse(manifest)))
  const selected = c.req.query('type')
  const filter = selected === 'blocks' || selected === 'plugins' ? selected : ''
  return c.html(catalogPage(items, filter, c.env.STUDIO_URL ?? 'https://bragbox.rsioex.workers.dev/admin'), 200, {
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"
  })
})
app.get('/api/releases', async c => {
  const { results } = await c.env.CATALOG.prepare('SELECT envelope FROM releases WHERE envelope IS NOT NULL ORDER BY release LIMIT 300').all<{ envelope: string }>()
  return c.json(results.map(row => JSON.parse(row.envelope)))
})
app.get('/api/releases/:publisher/:package/:version', async c => {
  const path = releasePath(identity.parse(c.req.param()))
  const row = await c.env.CATALOG.prepare('SELECT envelope FROM releases WHERE release = ? AND envelope IS NOT NULL').bind(path).first<{ envelope: string }>()
  return row ? c.json(JSON.parse(row.envelope)) : c.notFound()
})
app.get('/api/releases/:publisher/:package/:version/bundle', async c => {
  const path = releasePath(identity.parse(c.req.param()))
  const row = await c.env.CATALOG.prepare('SELECT digest FROM releases WHERE release = ? AND envelope IS NOT NULL').bind(path).first<{ digest: string }>()
  if (!row) return c.notFound()
  const artifact = await c.env.PACKAGES.get(objectKey(path, row.digest))
  return artifact ? new Response(artifact.body as unknown as ReadableStream, {
    headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment', 'X-Content-Type-Options': 'nosniff' }
  }) : c.notFound()
})
app.post('/api/submissions', bodyLimit({ maxSize: 950_000 }), async c => {
  const { manifest, bundle } = z.object({ manifest: marketplaceRelease, bundle: z.base64().optional() }).parse(await c.req.json())
  const tokens = JSON.parse(c.env.PUBLISHER_TOKEN_HASHES) as Record<string, unknown>
  if (!Object.hasOwn(tokens, manifest.publisher) || !authorized(c.req.header('Authorization'), tokens[manifest.publisher]))
    return c.json({ error: 'Publisher authentication required.' }, 401)
  const bytes = bundle ? Buffer.from(bundle, 'base64') : undefined
  if (manifest.format === 1 && (!bytes?.length || bytes.length > maxBundleBytes || hash(bytes) !== manifest.sha256))
    return c.json({ error: 'Invalid bundle size or checksum.' }, 400)
  if (manifest.format === 2 && bytes) return c.json({ error: 'Integrations submit a manifest only.' }, 400)
  const serialized = JSON.stringify(manifest)
  const digest = manifest.format === 1 ? manifest.sha256 : hash(serialized)
  if (Buffer.byteLength(serialized, 'utf8') > 12_000) return c.json({ error: 'Release manifest exceeds 12 KB.' }, 400)
  const path = releasePath(manifest)
  const existing = await c.env.CATALOG.prepare('SELECT 1 FROM releases WHERE release = ?').bind(path).first()
  if (existing) return c.json({ error: 'This release version already exists.' }, 409)
  if (bytes) await c.env.PACKAGES.put(objectKey(path, digest), bytes)
  const result = await c.env.CATALOG.prepare('INSERT OR IGNORE INTO releases (release, manifest, digest) VALUES (?, ?, ?)')
    .bind(path, serialized, digest).run()
  return result.meta.changes ? c.json({ release: path, status: 'pending', reviewDigest: digest }, 201) : c.json({ error: 'This release version already exists.' }, 409)
})
app.use('/api/review/*', async (c, next) => {
  if (!authorized(c.req.header('Authorization'), c.env.REVIEWER_TOKEN_HASH)) return c.json({ error: 'Reviewer authentication required.' }, 401)
  await next()
})
app.get('/api/review/pending', async c => {
  const { results } = await c.env.CATALOG.prepare('SELECT manifest, digest FROM releases WHERE envelope IS NULL ORDER BY release LIMIT 100').all<{ manifest: string; digest: string }>()
  return c.json(results.map(row => ({ manifest: JSON.parse(row.manifest), reviewDigest: row.digest })))
})
app.get('/api/review/:publisher/:package/:version/bundle', async c => {
  const path = releasePath(identity.parse(c.req.param()))
  const row = await c.env.CATALOG.prepare('SELECT digest FROM releases WHERE release = ?').bind(path).first<{ digest: string }>()
  const artifact = row && await c.env.PACKAGES.get(objectKey(path, row.digest))
  return artifact ? new Response(artifact.body as unknown as ReadableStream, {
    headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment' }
  }) : c.notFound()
})
app.post('/api/review/:publisher/:package/:version/approve', bodyLimit({ maxSize: 1024 }), async c => {
  const path = releasePath(identity.parse(c.req.param()))
  const { sha256 } = z.object({ sha256: z.string().regex(/^[a-f0-9]{64}$/) }).parse(await c.req.json())
  const row = await c.env.CATALOG.prepare('SELECT manifest FROM releases WHERE release = ? AND digest = ? AND envelope IS NULL').bind(path, sha256).first<{ manifest: string }>()
  if (!row) return c.json({ error: 'Pending release or reviewed checksum does not match.' }, 409)
  const key = createPrivateKey({ key: Buffer.from(c.env.MARKETPLACE_SIGNING_KEY, 'base64'), format: 'der', type: 'pkcs8' })
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Unexpected signing key')
  const payload = Buffer.from(row.manifest)
  const envelope = JSON.stringify({ payload: payload.toString('base64'), signature: sign(null, payload, key).toString('base64') })
  const result = await c.env.CATALOG.prepare('UPDATE releases SET envelope = ? WHERE release = ? AND envelope IS NULL AND digest = ?').bind(envelope, path, sha256).run()
  return result.meta.changes ? c.json({ release: path, status: 'published' }) : c.json({ error: 'Release was already approved.' }, 409)
})
export default app
