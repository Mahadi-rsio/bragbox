import { createHash, createHmac, createPublicKey, verify } from 'node:crypto'
import type { D1Database } from '@cloudflare/workers-types'
import { Hono } from 'hono'
import { marketplaceRelease, maxBundleBytes, packageName, releasePath, releaseVersion, signedBlockRelease } from '../../../packages/sdk/src/marketplace'
import type { MarketplaceRelease, MarketplaceListing } from '../../../packages/sdk/src/marketplace'
import { z } from 'zod'

export type MarketplaceService = { fetch(request: Request): Promise<Response> }
type InstallRow = { manifest: string; active: number }
const framePolicy = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"

async function boundedDownload(url: URL, limit: number, options: RequestInit = {}, service?: MarketplaceService) {
  const request = new Request(url, { ...options, redirect: 'manual', signal: AbortSignal.timeout(8000) })
  const response = await (service ? service.fetch(request) : fetch(request))
  if (!response.ok) throw new Error(`Marketplace request returned HTTP ${response.status}`)
  if (!response.ok || !response.body) throw new Error('Marketplace release unavailable')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) throw new Error('Marketplace response exceeds limit')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  return Buffer.concat(chunks)
}

export function studioMarketplace(db?: D1Database, origin?: string, signingKey?: string, siteSecret?: string, siteOrigin?: string, service?: MarketplaceService) {
  const routes = new Hono()
  const base = origin && new URL(origin)
  const key = signingKey && createPublicKey({ key: Buffer.from(signingKey, 'base64'), format: 'der', type: 'spki' })
  async function installed(activeOnly = false) {
    if (!db || !base || !key) return []
    const query = activeOnly ? 'SELECT manifest, active FROM marketplace_install WHERE active = 1' : 'SELECT manifest, active FROM marketplace_install'
    const { results } = await db.prepare(query).all<InstallRow>()
    return results.map(row => ({ ...marketplaceRelease.parse(JSON.parse(row.manifest)), installed: true, active: row.active === 1 }))
  }
  function readEnvelope(value: unknown): MarketplaceRelease {
    if (!key) throw new Error('Marketplace key unavailable')
    const envelope = signedBlockRelease.parse(value)
    const bytes = Buffer.from(envelope.payload, 'base64')
    if (!verify(null, bytes, key, Buffer.from(envelope.signature, 'base64'))) throw new Error('Invalid release signature')
    return marketplaceRelease.parse(JSON.parse(bytes.toString('utf8')))
  }
  const integrationSecret = (path: string) => {
    if (!siteSecret) throw new Error('Integration signing unavailable.')
    return createHmac('sha256', siteSecret).update('bragbox:marketplace:' + path).digest('hex')
  }
  async function dispatch(path: string, action: string, values: unknown) {
    if (!db || !base || !key) throw new Error('Marketplace unavailable.')
    const row = await db.prepare('SELECT manifest FROM marketplace_install WHERE release = ? AND active = 1')
      .bind(path).first<{ manifest: string }>()
    const release = row && marketplaceRelease.parse(JSON.parse(row.manifest))
    if (!release || release.format !== 2 || !Object.hasOwn(release.actions, action))
      throw new Error('Marketplace action unavailable.')
    const endpoint = new URL(release.endpoint)
    if (endpoint.origin === siteOrigin || endpoint.origin === base.origin) throw new Error('Integration endpoint unavailable.')
    const contract = release.actions[action]
    const fields = (definitions: typeof contract.input) => z.strictObject(Object.fromEntries(Object.entries(definitions).map(([field, type]) =>
      [field, type === 'number' ? z.number() : type === 'boolean' ? z.boolean() : z.string().max(4000)])))
    const payload = JSON.stringify({ release: path, action, input: fields(contract.input).parse(values) })
    const issuedAt = Math.floor(Date.now() / 1000).toString()
    const signature = createHmac('sha256', integrationSecret(path)).update(issuedAt + '.' + payload).digest('hex')
    const bytes = await boundedDownload(endpoint, 24_000, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Bragbox-Timestamp': issuedAt, 'X-Bragbox-Signature': signature },
      body: payload
    })
    return fields(contract.output).parse(JSON.parse(bytes.toString('utf8')))
  }
  if (!db || !base || !key) return { routes, installed, dispatch }
  if (base.protocol !== 'https:' || base.username || base.password || key.asymmetricKeyType !== 'ed25519')
    throw new Error('Marketplace requires an HTTPS origin and an Ed25519 public key')
  const downloadRelease = (path: string, limit: number) => boundedDownload(new URL(path, base), limit, {}, service)
  const fetchCatalog = async () => z.array(z.unknown()).max(300)
    .parse(JSON.parse((await downloadRelease('/api/releases', 2_000_000)).toString('utf8')))
  routes.get('/healthz/marketplace', async c => {
    try {
      const catalog = await fetchCatalog()
      catalog.forEach(readEnvelope)
      return c.json({ status: 'ok' }, 200, { 'Cache-Control': 'no-store' })
    } catch (error) {
      console.warn('Marketplace health check failed:', error instanceof Error ? error.message : 'unknown error')
      return c.json({ status: 'unavailable' }, 503, { 'Cache-Control': 'no-store' })
    }
  })
  routes.get('/api/admin/marketplace', async c => {
    const local = await installed()
    const entries = new Map<string, MarketplaceListing>(local.map(release => [releasePath(release), release]))
    try {
      const catalog = await fetchCatalog()
      let skipped = 0
      for (const value of catalog) {
        try {
          const release = readEnvelope(value)
          if (!entries.has(releasePath(release))) entries.set(releasePath(release), { ...release, installed: false, active: false })
        } catch { skipped++ }
      }
      return c.json({ releases: [...entries.values()], online: true, ...(skipped ? { skipped } : {}) })
    } catch (error) {
      console.warn('Marketplace catalog request failed:', error instanceof Error ? error.message : 'unknown error')
      return c.json({ releases: local, online: false })
    }
  })
  routes.put('/api/admin/marketplace/:publisher/:package/:version', async c => {
    const identity = z.object({ publisher: packageName, package: packageName, version: releaseVersion }).parse(c.req.param())
    const path = releasePath(identity)
    const { action } = z.object({ action: z.enum(['install', 'enable', 'disable', 'uninstall']) }).parse(await c.req.json())
    const current = await db.prepare('SELECT active FROM marketplace_install WHERE release = ?').bind(path).first()
    if (action === 'uninstall') {
      await db.batch([
        db.prepare('DELETE FROM marketplace_chunk WHERE release = ?').bind(path),
        db.prepare('DELETE FROM marketplace_install WHERE release = ?').bind(path)
      ])
    } else if (action === 'disable' || action === 'enable') {
      if (!current) return c.json({ error: 'Install this release first.' }, 409)
      await db.prepare('UPDATE marketplace_install SET active = ? WHERE release = ?').bind(Number(action === 'enable'), path).run()
    } else if (!current) {
      try {
        const release = readEnvelope(JSON.parse((await downloadRelease(`/api/releases/${path}`, 200_000)).toString('utf8')))
        if (releasePath(release) !== path) throw new Error('Release identity mismatch')
        const bundle = release.format === 1 ? await downloadRelease(`/api/releases/${path}/bundle`, maxBundleBytes) : Buffer.alloc(0)
        if (release.format === 1 && createHash('sha256').update(bundle).digest('hex') !== release.sha256) throw new Error('Bundle integrity check failed')
        const statements = [db.prepare('INSERT INTO marketplace_install (release, manifest, active) VALUES (?, ?, 1)').bind(path, JSON.stringify(release))]
        for (let offset = 0; offset < bundle.length; offset += 48_000) {
          statements.push(db.prepare('INSERT INTO marketplace_chunk (release, position, content) VALUES (?, ?, ?)')
            .bind(path, offset, bundle.subarray(offset, offset + 48_000).toString('base64')))
        }
        await db.batch(statements)
      } catch {
        if (!await db.prepare('SELECT active FROM marketplace_install WHERE release = ?').bind(path).first())
          return c.json({ error: 'The release could not be downloaded, verified, or installed.' }, 502)
      }
    }
    return c.json({ ok: true })
  })
  routes.get('/api/admin/marketplace/:publisher/:package/:version/signing-secret', async c => {
    const identity = z.object({ publisher: packageName, package: packageName, version: releaseVersion }).parse(c.req.param())
    const path = releasePath(identity)
    const row = await db.prepare('SELECT manifest FROM marketplace_install WHERE release = ?').bind(path).first<{ manifest: string }>()
    if (!row || marketplaceRelease.parse(JSON.parse(row.manifest)).format !== 2) return c.notFound()
    return c.json({ secret: integrationSecret(path) })
  })
  routes.get('/marketplace-frame/:publisher/:package/:version', async c => {
    const identity = z.object({ publisher: packageName, package: packageName, version: releaseVersion }).safeParse(c.req.param())
    if (!identity.success) return c.notFound()
    const { results } = await db.prepare(`SELECT content FROM marketplace_chunk JOIN marketplace_install USING (release)
      WHERE release = ? AND active = 1 ORDER BY position`).bind(releasePath(identity.data)).all<{ content: string }>()
    if (!results.length) return c.notFound()
    return c.html(Buffer.concat(results.map(row => Buffer.from(row.content, 'base64'))).toString('utf8'), 200, {
      'Content-Security-Policy': releasePath(identity.data) === 'bragbox/essential-blocks/1.0.0'
        ? framePolicy.replace('img-src data:', "img-src 'self' data: https:")
        : framePolicy,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff'
    })
  })
  return { routes, installed, dispatch }
}
