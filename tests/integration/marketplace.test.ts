import { createHash, createHmac, generateKeyPairSync } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { D1Database, R2Bucket } from '@cloudflare/workers-types'
import { Miniflare } from 'miniflare'
import { expect, test, vi } from 'vitest'
import { appConfig, fromPuck, toPuck } from '../../apps/admin/src/app-config'
import marketplace from '../../apps/marketplace/worker'
import { studioMarketplace } from '../../apps/server/src/marketplace'

test('publishes a reviewed block, installs verified bytes into D1, and renders the local copy offline', async () => {
  const runtime = new Miniflare({ script: 'export default {}', modules: true, d1Databases: ['CATALOG', 'STUDIO'], r2Buckets: ['PACKAGES'] })
  const digest = (value: string) => createHash('sha256').update(value).digest('hex')
  try {
    const catalog = await runtime.getD1Database('CATALOG') as unknown as D1Database
    const studio = await runtime.getD1Database('STUDIO') as unknown as D1Database
    for (const [db, file] of [[catalog, 'apps/marketplace/schema.sql'], [studio, 'deploy/cloudflare/migrations/0002_marketplace.sql']] as const) {
      const schema = await readFile(file, 'utf8')
      await db.batch(schema.split(';').filter(statement => statement.trim()).map(statement => db.prepare(statement)))
    }
    const keys = generateKeyPairSync('ed25519')
    const env = {
      CATALOG: catalog, PACKAGES: await runtime.getR2Bucket('PACKAGES') as unknown as R2Bucket,
      MARKETPLACE_SIGNING_KEY: keys.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
      PUBLISHER_TOKEN_HASHES: JSON.stringify({ example: digest('publisher-token') }),
      REVIEWER_TOKEN_HASH: digest('review-token')
    }
    const html = '<!doctype html><h2>Test block</h2><!--' + 'x'.repeat(60_000) + '-->'
    const manifest = {
      format: 1, publisher: 'example', package: 'hero', version: '1.0.0', name: 'Example hero', description: 'A heading',
      sha256: digest(html), blocks: [{ id: 'hero', label: 'Hero', fields: { title: { type: 'text', label: 'Title' } } }]
    }
    const release = 'example/hero/1.0.0'
    const post = (token: string, data: unknown) => ({
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(data)
    })
    const submission = { manifest, bundle: Buffer.from(html).toString('base64') }
    expect((await marketplace.request('/api/submissions', post('wrong-token', submission), env)).status).toBe(401)
    expect((await marketplace.request('/api/submissions', post('publisher-token', submission), env)).status).toBe(201)
    expect(await (await marketplace.request('/api/releases', {}, env)).json()).toEqual([])
    expect((await marketplace.request(`/api/review/${release}/approve`, post('review-token', { sha256: manifest.sha256 }), env)).status).toBe(200)

    const fetchStub = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => marketplace.request(input instanceof Request ? input.url : String(input), {}, env))
    const host = studioMarketplace(studio, 'https://market.example', keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), 'studio-secret', 'https://studio.example')
    const list = async () => (await host.routes.request('/api/admin/marketplace')).json()
    expect(await list()).toEqual({ releases: [{ ...manifest, installed: false, active: false }], online: true, backendEnabled: false })
    const change = (action: string) => host.routes.request(`/api/admin/marketplace/${release}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action })
    })
    const object = `marketplace/${release}/${manifest.sha256}.html`
    await env.PACKAGES.put(object, 'tampered')
    expect((await change('install')).status).toBe(502)
    expect(await host.installed()).toEqual([])
    await env.PACKAGES.put(object, html)
    expect((await change('install')).status).toBe(200)
    fetchStub.mockRejectedValue(new Error('offline'))
    expect(await list()).toEqual({ releases: [{ ...manifest, installed: true, active: true }], online: false, backendEnabled: false })
    const boundHost = studioMarketplace(studio, 'https://market.example',
      keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), 'studio-secret', 'https://studio.example',
      { fetch: async request => marketplace.request(request.url, {}, env) })
    expect((await boundHost.routes.request('/healthz/marketplace')).status).toBe(200)
    const available = (await host.installed(true)).filter(release => release.format === 1)
    const editor = appConfig([], available)
    const savedNodes = [{ id: `market:${release}/hero-example`, type: `market:${release}/hero`, props: { title: 'Saved' } }]
    expect(toPuck(savedNodes).content[0].props.id).not.toContain(':')
    expect(fromPuck(toPuck(savedNodes))).toEqual(savedNodes)
    expect(editor.categories?.marketplace).toMatchObject({
      defaultExpanded: true, components: [`puck-safe-market_c${release}/hero`]
    })

    const frame = () => host.routes.request(`/marketplace-frame/${release}`)
    const rendered = await frame()
    expect(await rendered.text()).toBe(html)
    expect(rendered.headers.get('Content-Security-Policy')).toContain("sandbox allow-scripts; default-src 'none'")
    expect((await change('disable')).status).toBe(200)
    expect((await frame()).status).toBe(404)
    expect((await change('enable')).status).toBe(200)
    expect((await frame()).status).toBe(200)
    expect((await change('uninstall')).status).toBe(200)
    expect(await host.installed()).toEqual([])
    expect((await frame()).status).toBe(404)
    fetchStub.mockImplementation(async input => marketplace.request(input instanceof Request ? input.url : String(input), {}, env))
    expect((await list()).releases[0]).toMatchObject({ installed: false, active: false })
    expect((await change('install')).status).toBe(200)
    expect(await (await frame()).text()).toBe(html)

    const integration = {
      format: 2, publisher: 'example', package: 'notifications', version: '1.0.0',
      name: 'Notifications', description: 'Send messages',
      endpoint: 'https://notifications.publisher.com/webhook',
      actions: { send: { input: { message: 'string' }, output: { delivered: 'boolean' } } }
    }
    const integrationPath = 'example/notifications/1.0.0'
    const pending = await marketplace.request('/api/submissions', post('publisher-token', { manifest: integration }), env)
    expect(pending.status).toBe(201)
    const { reviewDigest } = await pending.json() as { reviewDigest: string }
    expect((await marketplace.request(`/api/review/${integrationPath}/approve`, post('review-token', { sha256: reviewDigest }), env)).status).toBe(200)
    fetchStub.mockImplementation(async (input, init) => {
      if ((input instanceof Request ? input.url : String(input)) !== integration.endpoint) return marketplace.request(input instanceof Request ? input.url : String(input), {}, env)
      if (input instanceof Request) init = { headers: input.headers, redirect: input.redirect, body: await input.text() }
      const headers = new Headers(init?.headers)
      const signingKey = createHmac('sha256', 'studio-secret').update('bragbox:marketplace:' + integrationPath).digest('hex')
      expect(init?.redirect).toBe('manual')
      expect(headers.get('X-Bragbox-Signature')).toBe(createHmac('sha256', signingKey)
        .update(headers.get('X-Bragbox-Timestamp') + '.' + init?.body).digest('hex'))
      expect(JSON.parse(String(init?.body))).toEqual({ release: integrationPath, action: 'send', input: { message: 'Hello' } })
      return Response.json({ delivered: true })
    })
    expect((await host.routes.request(`/api/admin/marketplace/${integrationPath}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'install' })
    })).status).toBe(200)
    expect(await host.dispatch(integrationPath, 'send', { message: 'Hello' })).toEqual({ delivered: true })
    await expect(host.dispatch(integrationPath, 'send', { message: 'Hello', private: 'not declared' })).rejects.toThrow()

    const handler = 'export const onSubmit = input => input'
    const executable = { ...manifest, format: 3, sdkVersion: 1, package: 'contact', backendSha256: digest(handler),
      form: { id: 'contact', fields: { email: { type: 'email', label: 'Email', required: true, maxLength: 254 } } }
    }
    const executablePath = 'example/contact/1.0.0'
    const submitted = await marketplace.request('/api/submissions', post('publisher-token', {
      manifest: executable, bundle: submission.bundle, backend: Buffer.from(handler).toString('base64')
    }), env)
    expect(submitted.status).toBe(201)
    const review = await submitted.json() as { reviewDigest: string }
    expect((await marketplace.request(`/api/releases/${executablePath}/backend`, {}, env)).status).toBe(404)
    expect((await marketplace.request(`/api/review/${executablePath}/approve`,
      post('review-token', { sha256: review.reviewDigest }), env)).status).toBe(409)
    expect((await marketplace.request(`/api/review/${executablePath}/approve`,
      post('review-token', { sha256: review.reviewDigest, approveBackend: true }), env)).status).toBe(200)
    const artifact = await marketplace.request(`/api/releases/${executablePath}/backend`, {}, env)
    expect(await artifact.text()).toBe(handler)
    expect((await host.routes.request(`/api/admin/marketplace/${executablePath}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'install', approveBackend: true })
    })).status).toBe(409)

  } finally {
    vi.restoreAllMocks()
    await runtime.dispose()
  }
}, 20_000)
