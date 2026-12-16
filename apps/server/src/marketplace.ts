import { createHash, createHmac, createPublicKey, randomUUID, timingSafeEqual, verify } from 'node:crypto'
import type { D1Database } from '@cloudflare/workers-types'
import { Hono } from 'hono'
import { html, raw } from 'hono/html'
import { bodyLimit } from 'hono/body-limit'
import { d1MarketplaceStorage, type MarketplaceStorage } from './marketplace-storage'
import { marketplaceRelease, maxBundleBytes, packageName, releasePath, releaseVersion, signedBlockRelease } from '../../../packages/sdk/src/marketplace'
import type { MarketplaceRelease, MarketplaceListing } from '../../../packages/sdk/src/marketplace'
import { z } from 'zod'

export type MarketplaceService = { fetch(request: Request): Promise<Response> }
type PublicBlock = { app: string; type: string; title?: string; description?: string }
const formParams = z.object({ slug: z.string().regex(/^[a-z0-9-]{1,120}$/), node: z.string().min(1).max(160) })
const framePolicy = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"

async function boundedDownload(url: URL, limit: number, options: RequestInit = {}, service?: MarketplaceService) {
  const request = new Request(url, { ...options, redirect: 'manual', signal: AbortSignal.timeout(8000) })
  const response = await (service ? service.fetch(request) : fetch(request))
  if (!response.ok) throw new Error(`Marketplace request returned HTTP ${response.status}`)
  if (!response.body) throw new Error('Marketplace release unavailable')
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

export function studioMarketplace(db?: D1Database, origin?: string, signingKey?: string, siteSecret?: string, siteOrigin?: string, service?: MarketplaceService, local?: MarketplaceStorage, published?: (slug: string, node: string) => Promise<PublicBlock | undefined>) {
  const routes = new Hono()
  const store = local ?? (db && d1MarketplaceStorage(db))
  const base = origin && new URL(origin)
  const key = signingKey && createPublicKey({ key: Buffer.from(signingKey, 'base64'), format: 'der', type: 'spki' })
  async function installed(activeOnly = false) {
    if (!store || !base || !key) return []
    const rows = await store.list(activeOnly)
    return rows.map(row => {
      const release = marketplaceRelease.parse(JSON.parse(row.manifest))
      return { ...release, installed: true, active: row.active === 1 && (release.format !== 3 || !!store.backend?.enabled) }
    }).filter(row => !activeOnly || row.active)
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
    if (!store || !base || !key) throw new Error('Marketplace unavailable.')
    const row = await store.get(path)
    if (!row?.active) throw new Error('Marketplace action unavailable.')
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
  if (!store || !base || !key) return { routes, installed, dispatch }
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
      return c.json({ releases: [...entries.values()], online: true, backendEnabled: !!store.backend?.enabled, ...(skipped ? { skipped } : {}) })
    } catch (error) {
      console.warn('Marketplace catalog request failed:', error instanceof Error ? error.message : 'unknown error')
      return c.json({ releases: local, online: false, backendEnabled: !!store.backend?.enabled })
    }
  })
  routes.put('/api/admin/marketplace/:publisher/:package/:version', async c => {
    const identity = z.object({ publisher: packageName, package: packageName, version: releaseVersion }).parse(c.req.param())
    const path = releasePath(identity)
    const { action, approveBackend, storage } = z.object({
      action: z.enum(['install', 'enable', 'disable', 'uninstall']),
      approveBackend: z.boolean().optional(), storage: z.enum(['sqlite', 'postgres']).default('sqlite')
    }).parse(await c.req.json())
    const current = await store.get(path)
    if (action === 'uninstall') await store.remove(path)
    else if (action === 'disable' || action === 'enable') {
      if (!current) return c.json({ error: 'Install this release first.' }, 409)
      const release = marketplaceRelease.parse(JSON.parse(current.manifest))
      if (action === 'enable' && release.format === 3 && (!store.backend?.enabled || !approveBackend))
        return c.json({ error: 'Enable trusted backend execution and approve this release.' }, 409)
      await store.activate(path, action === 'enable')
    } else if (!current) {
      try {
        const release = readEnvelope(JSON.parse((await downloadRelease(`/api/releases/${path}`, 200_000)).toString('utf8')))
        if (releasePath(release) !== path) throw new Error('Release identity mismatch')
        if (release.format === 3 && (!store.backend?.enabled || !approveBackend))
          return c.json({ error: 'This release requires Docker Studio and explicit trusted-code approval.' }, 409)
        const bundle = release.format !== 2 ? await downloadRelease(`/api/releases/${path}/bundle`, maxBundleBytes) : Buffer.alloc(0)
        if (release.format !== 2 && createHash('sha256').update(bundle).digest('hex') !== release.sha256)
          throw new Error('Bundle integrity check failed')
        let backend: Buffer | undefined
        if (release.format === 3) {
          backend = await downloadRelease(`/api/releases/${path}/backend`, maxBundleBytes)
          if (createHash('sha256').update(backend).digest('hex') !== release.backendSha256) throw new Error('Backend integrity check failed')
          await store.backend!.prepare(release, storage)
        }
        await store.install(path, release, bundle, backend, storage)
      } catch (error) {
        if (!await store.get(path)) return c.json({ error: error instanceof Error ? error.message : 'The release could not be installed.' }, 502)
      }
    }
    return c.json({ ok: true })
  })
  routes.get('/api/admin/marketplace/:publisher/:package/:version/signing-secret', async c => {
    const identity = z.object({ publisher: packageName, package: packageName, version: releaseVersion }).parse(c.req.param())
    const path = releasePath(identity)
    const row = await store.get(path)
    if (!row || marketplaceRelease.parse(JSON.parse(row.manifest)).format !== 2) return c.notFound()
    return c.json({ secret: integrationSecret(path) })
  })
  routes.get('/marketplace-frame/:publisher/:package/:version', async c => {
    const identity = z.object({ publisher: packageName, package: packageName, version: releaseVersion }).safeParse(c.req.param())
    if (!identity.success) return c.notFound()
    const path = releasePath(identity.data)
    const frame = await store.frame(path)
    if (!frame) return c.notFound()
    const installed = await store.get(path)
    const isForm = installed && marketplaceRelease.parse(JSON.parse(installed.manifest)).format === 3
    const policy = isForm ? framePolicy.replace('sandbox allow-scripts;', 'sandbox allow-scripts allow-forms;')
      : path === 'bragbox/essential-blocks/1.0.0' ? framePolicy.replace('img-src data:', "img-src 'self' data: https:") : framePolicy
    return c.html(frame.toString('utf8'), 200, {
      'Content-Security-Policy': policy,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff'
    })
  })
  routes.get('/api/admin/marketplace/:publisher/:package/:version/inbox', async c => {
    const parsed = z.object({ publisher: packageName, package: packageName, version: releaseVersion }).safeParse(c.req.param())
    if (!parsed.success || !store.backend) return c.notFound()
    const row = await store.get(releasePath(parsed.data))
    if (!row) return c.notFound()
    const release = marketplaceRelease.parse(JSON.parse(row.manifest))
    if (release.format !== 3) return c.notFound()
    return c.json(await store.backend.inbox(release, row.storage ?? 'sqlite'))
  })

  async function publicForm(slug: string, node: string) {
    if (!store?.backend?.enabled || !published || !siteSecret) return
    const block = await published(slug, node)
    if (!block?.type.startsWith('market:')) return
    const type = block.type.slice(7)
    const index = type.lastIndexOf('/')
    const path = type.slice(0, index)
    const row = await store.get(path)
    if (!row?.active) return
    const release = marketplaceRelease.parse(JSON.parse(row.manifest))
    if (release.format !== 3 || !release.blocks.some(item => item.id === type.slice(index + 1))) return
    return { release, storage: row.storage ?? 'sqlite', app: block.app, title: block.title, description: block.description }
  }
  function tokenSignature(app: string, node: string, path: string, ticket: string) {
    return createHmac('sha256', siteSecret!).update(JSON.stringify(['bragbox-form', app, node, path, ticket])).digest('hex')
  }
  const publicFormScript = `const form = document.querySelector('form');
let token;
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button');
  const status = form.querySelector('[role=status]');
  button.disabled = true;
  try {
    if (!token) {
      const ticket = await fetch(form.dataset.endpoint);
      if (!ticket.ok) throw new Error('This form is unavailable.');
      token = (await ticket.json()).token;
    }
    const result = await fetch(form.dataset.endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, values: Object.fromEntries(new FormData(form)) })
    });
    if (!result.ok) {
      if (result.status === 403) token = undefined;
      throw new Error((await result.json()).error || 'Could not send the message.');
    }
    token = undefined;
    form.reset();
    status.textContent = 'Message sent.';
  } catch (error) { status.textContent = error.message; }
  finally { button.disabled = false; }
});`
  const scriptHash = createHash('sha256').update(publicFormScript).digest('base64')
  routes.get('/forms/:slug/:node', async c => {
    const params = formParams.safeParse(c.req.param())
    if (!params.success) return c.notFound()
    const { slug, node } = params.data
    const form = await publicForm(slug, node)
    if (!form) return c.notFound()
    const endpoint = `/api/public/forms/${encodeURIComponent(slug)}/${encodeURIComponent(node)}`
    return c.html(html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
      <title>${form.title || form.release.name}</title><link rel="stylesheet" href="/site.css"></head><body class="site"><main>
      <h1>${form.title || form.release.name}</h1>${form.description ? html`<p>${form.description}</p>` : ''}<form class="site-contact" data-endpoint="${endpoint}">
      ${Object.entries(form.release.form.fields).map(([name, field]) => html`<label>${field.label}
        ${field.type === 'textarea'
          ? html`<textarea name="${name}" maxlength="${field.maxLength}" ${field.required ? 'required' : ''}></textarea>`
          : html`<input name="${name}" type="${field.type}" maxlength="${field.maxLength}" ${field.required ? 'required' : ''}>`}
      </label>`)}
      <button class="site-button" type="submit">Send message</button><p role="status"></p></form></main>
      <script>${raw(publicFormScript)}</script></body></html>`, 200, {
      'Content-Security-Policy': `default-src 'none'; connect-src 'self'; style-src 'self'; script-src 'sha256-${scriptHash}'; base-uri 'none'; form-action 'none'`,
      'Cache-Control': 'no-store'
    })
  })
  routes.get('/api/public/forms/:slug/:node', async c => {
    const params = formParams.safeParse(c.req.param())
    if (!params.success) return c.notFound()
    const { slug, node } = params.data
    const form = await publicForm(slug, node)
    if (!form) return c.notFound()
    const ticket = `${randomUUID()}.${Date.now() + 10 * 60_000}`
    return c.json({ token: ticket + '.' + tokenSignature(form.app, node, releasePath(form.release), ticket) })
  })
  routes.post('/api/public/forms/:slug/:node', bodyLimit({ maxSize: 48_000 }), async c => {
    const params = formParams.safeParse(c.req.param())
    if (!params.success) return c.notFound()
    const { slug, node } = params.data
    const form = await publicForm(slug, node)
    if (!form || !store.backend) return c.notFound()
    const { token, values } = z.object({
      token: z.string().regex(/^[a-f0-9-]{36}\.\d{13}\.[a-f0-9]{64}$/), values: z.unknown()
    }).parse(await c.req.json())
    const [id, expiry, signature] = token.split('.')
    const expected = tokenSignature(form.app, node, releasePath(form.release), id + '.' + expiry)
    if (Number(expiry) < Date.now() || !timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(expected, 'hex')))
      return c.json({ error: 'The form token expired or is invalid.' }, 403)
    const shape = Object.fromEntries(Object.entries(form.release.form.fields).map(([key, field]) => {
      const validator = (field.type === 'email' ? z.email() : z.string()).trim().max(field.maxLength)
      return [key, field.required ? validator.min(1) : z.union([validator, z.literal('')]).optional()]
    }))
    const inputs = z.strictObject(shape).parse(values)
    const fields = Object.fromEntries(Object.entries(inputs).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
    try {
      await store.backend.submit(form.release, form.storage, { app: form.app, node, id, values: fields })
    } catch (error) {
      console.warn('Marketplace form submission failed', { release: releasePath(form.release), type: error instanceof Error ? error.name : 'unknown' })
      return c.json({ error: 'Unable to accept the submission. Try again shortly.' }, 503)
    }
    return c.json({ ok: true })
  })
  return { routes, installed, dispatch }
}
