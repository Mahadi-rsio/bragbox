import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { getMigrations } from 'better-auth/db/migration'
import { Hono } from 'hono'
import { expect, test } from 'vitest'
import { createApp } from '../../apps/server/src/app'
import { localMarketplace } from '../../apps/server/src/local-marketplace'
import { connect, migrate } from '../../packages/database/src/index'
import { simpleAuthFields, simpleAuthRelease } from '../../packages/sdk/src/simple-auth'

test('a standalone Studio installs trusted code, publishes a form, and retains submissions across reinstall', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'bragbox-docker-marketplace-'))
  const file = join(temp, 'studio.sqlite')
  const artifacts = join(temp, 'artifacts')
  const { db, type } = connect(undefined, file)
  const baseURL = new URL('http://studio.local')
  const secret = 'integration-only-studio-secret-over-32-characters'
  const bootstrap = 'integration-only-bootstrap-key'
  const keys = generateKeyPairSync('ed25519')
  const marketplaceKey = keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
  const digest = (input: string) => createHash('sha256').update(input).digest('hex')
  const handler = await readFile('apps/marketplace/contact-form/handler.mjs', 'utf8')
  const ui = '<!doctype html><h1>Contact preview</h1>'
  const release = {
    format: 3, sdkVersion: 1, publisher: 'example', package: 'contact-form', version: '1.0.0',
    name: 'Contact Form', description: 'Contact messages', sha256: digest(ui), backendSha256: digest(handler),
    blocks: [{ id: 'contact', label: 'Contact Form', fields: { title: { label: 'Heading', type: 'text' } } }],
    form: { id: 'contact', fields: {
      name: { label: 'Name', type: 'text', required: true, maxLength: 120 },
      email: { label: 'Email', type: 'email', required: true, maxLength: 254 },
      message: { label: 'Message', type: 'textarea', required: true, maxLength: 4000 }
    } }
  }
  const path = 'example/contact-form/1.0.0'
  const authUI = await readFile('apps/marketplace/simple-auth/preview.html', 'utf8')
  const authRelease = {
    format: 1, publisher: 'bragbox', package: 'simple-auth', version: '1.0.0',
    name: 'Bragbox Simple Auth', description: 'App sign-in', sha256: digest(authUI),
    blocks: [{ id: 'sign-in', label: 'Simple Auth Sign-in', fields: simpleAuthFields }]
  }
  const signed = (manifest: unknown) => {
    const payload = Buffer.from(JSON.stringify(manifest))
    return { payload: payload.toString('base64'), signature: sign(null, payload, keys.privateKey).toString('base64') }
  }
  let online = true
  let corrupt = false
  const catalog = {
    async fetch(request: Request) {
      if (!online) throw new Error('Marketplace is offline')
      const url = new URL(request.url).pathname
      if (url === '/api/releases') return Response.json([signed(release), signed(authRelease)])
      if (url.endsWith('/' + simpleAuthRelease + '/bundle')) return new Response(authUI)
      if (url.endsWith('/' + simpleAuthRelease)) return Response.json(signed(authRelease))
      if (url.endsWith('/bundle')) return new Response(ui)
      if (url.endsWith('/backend')) return new Response(corrupt ? 'wrong artifact' : handler)
      return Response.json(signed(release))
    }
  }
  const boot = (disabled = false) => createApp({
    db, type, secret, bootstrap, baseURL, media: new Hono(), marketplaceOrigin: 'https://market.example',
    marketplaceKey, marketplaceService: catalog,
    marketplaceStorage: localMarketplace(file, artifacts, async () => undefined, disabled)
  }).app
  try {
    await migrate(db)
    await (await getMigrations({ database: { db, type }, secret, baseURL: baseURL.origin, emailAndPassword: { enabled: true } })).runMigrations()
    let app = boot()
    let cookie = ''
    const request = (url: string, method = 'GET', body?: unknown, admin: boolean | string = false) => app.request(url, {
      method, headers: { Origin: baseURL.origin, ...(admin ? { Cookie: typeof admin === 'string' ? admin : cookie } : {}), 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    const credentials = { email: 'owner@example.test', password: 'independent-password-for-integration' }
    expect((await request('/api/install', 'POST', { ...credentials, token: bootstrap, name: 'Docker Studio', description: '', theme: 'default' })).status).toBe(201)
    const login = await request('/api/auth/sign-in/email', 'POST', credentials)
    expect(login.status).toBe(200)
    cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
    const plugin = '/api/admin/marketplace/' + path
    const apply = (action: string, approveBackend = false, storage = 'sqlite') => request(plugin, 'PUT', { action, approveBackend, storage }, true)
    expect((await apply('install')).status).toBe(409)
    expect((await apply('install', true, 'postgres')).status).toBe(502)
    corrupt = true
    expect((await apply('install', true)).status).toBe(502)
    corrupt = false
    expect((await apply('install', true)).status).toBe(200)
    const authPlugin = '/api/admin/marketplace/' + simpleAuthRelease
    expect((await request(authPlugin, 'PUT', { action: 'install' }, true)).status).toBe(200)
    expect(await (await request('/marketplace-frame/' + path)).text()).toBe(ui)
    const created = await request('/api/admin/apps', 'POST', { title: 'Public Contact', slug: 'contact', template: 'blank' }, true)
    const { id } = await created.json() as { id: string }
    const entry = await (await request('/api/admin/apps/' + id, 'GET', undefined, true)).json() as { version: number; draft: string }
    const document = JSON.parse(entry.draft)
    document.shared = [{ id: 'login', type: 'market:' + simpleAuthRelease + '/sign-in', props: {
      title: 'Members sign in', description: 'Use your invitation.', button: 'Continue'
    } }]
    document.screens[0].nodes = [{ id: 'contact-node', type: 'market:' + path + '/contact', props: { title: 'Contact us' } }]
    const form = '/api/public/forms/contact/contact-node'
    expect((await request(form)).status).toBe(404)
    expect((await request('/api/apps/contact')).status).toBe(404)
    expect((await request('/api/admin/apps/' + id, 'PUT', { version: entry.version, publish: true, document }, true)).status).toBe(200)
    const signedOut = await request('/api/apps/contact')
    expect(signedOut.status).toBe(401)
    expect(await signedOut.json()).toEqual({ error: 'Sign in to this app.', signIn: document.shared[0].props })
    expect((await request('/api/apps/contact', 'GET', undefined, true)).status).toBe(401)
    const appLogin = await request('/api/apps/contact/auth/sign-in/email', 'POST', credentials)
    expect(appLogin.status).toBe(200)
    const appCookies = appLogin.headers.getSetCookie()
    expect(appCookies[0]).toContain('Path=/api/apps/contact')
    const appCookie = appCookies.map(value => value.split(';')[0]).join('; ')
    expect((await request('/api/apps/contact', 'GET', undefined, appCookie)).status).toBe(200)
    expect((await request('/api/admin/apps', 'GET', undefined, appCookie)).status).toBe(401)
    const other = await (await request('/api/admin/apps', 'POST', { title: 'Other app', slug: 'other', template: 'blank' }, true)).json() as { id: string }
    expect((await request('/api/admin/apps/' + other.id, 'PUT', { version: 1, publish: true, document }, true)).status).toBe(200)
    expect((await request('/api/apps/other', 'GET', undefined, appCookie)).status).toBe(401)
    expect((await request('/api/apps/contact/auth/sign-out', 'POST', {}, appCookie)).status).toBe(200)
    expect((await request('/api/apps/contact', 'GET', undefined, appCookie)).status).toBe(401)
    expect((await request('/api/admin/apps', 'GET', undefined, true)).status).toBe(200)
    expect((await request(authPlugin, 'PUT', { action: 'disable' }, true)).status).toBe(200)
    expect(await (await request('/api/apps/contact')).json()).toEqual({ error: 'Sign in to this app.' })
    const updated = await (await request('/api/admin/apps/' + id, 'GET', undefined, true)).json() as { version: number }
    document.shared = []
    delete document.visibility
    expect((await request('/api/admin/apps/' + id, 'PUT', { version: updated.version, publish: true, document }, true)).status).toBe(200)
    expect(await (await request('/api/apps/contact')).json()).toMatchObject({ user: null, role: 'guest', members: [] })
    expect((await request('/api/apps/contact?signin=1')).status).toBe(401)
    expect((await request('/api/apps/contact/query/private')).status).toBe(401)
    expect(await (await request('/forms/contact/contact-node')).text()).toContain('Send message')
    const { token } = await (await request(form)).json() as { token: string }
    const values = { name: 'Jane Doe', email: 'JANE@example.com', message: 'Hello from Docker.' }
    expect((await request(form, 'POST', { token, values: { ...values, email: 'incorrect' } })).status).toBe(400)
    const submissions = await Promise.all([request(form, 'POST', { token, values }), request(form, 'POST', { token, values })])
    expect(submissions.map(response => response.status)).toEqual([200, 200])
    const inbox = () => request(plugin + '/inbox', 'GET', undefined, true)
    expect((await request(plugin + '/inbox')).status).toBe(401)
    expect(await (await inbox()).json()).toMatchObject([{ values: { ...values, email: 'jane@example.com' } }])
    expect((await apply('disable')).status).toBe(200)
    expect((await request(form)).status).toBe(404)
    expect((await apply('enable')).status).toBe(409)
    expect((await apply('enable', true)).status).toBe(200)
    expect((await apply('uninstall')).status).toBe(200)
    expect((await request(form)).status).toBe(404)
    expect((await apply('install', true)).status).toBe(200)
    online = false
    app = boot()
    expect((await request('/api/admin/marketplace', 'GET', undefined, true)).status).toBe(200)
    expect((await request(form)).status).toBe(200)
    expect(await (await inbox()).json()).toHaveLength(1)
    app = boot(true)
    expect((await request(form)).status).toBe(404)
    expect(await (await inbox()).json()).toHaveLength(1)
    const restoredFile = join(temp, 'restored.sqlite')
    const source = new DatabaseSync(file)
    try { await backup(source, restoredFile) } finally { source.close() }
    const restoredArtifacts = join(temp, 'restored-artifacts')
    await cp(artifacts, restoredArtifacts, { recursive: true })
    const restored = connect(undefined, restoredFile)
    try {
      app = createApp({
        ...restored, secret, bootstrap, baseURL, media: new Hono(), marketplaceOrigin: 'https://market.example',
        marketplaceKey, marketplaceService: catalog, marketplaceStorage: localMarketplace(restoredFile, restoredArtifacts, async () => undefined, false)
      }).app
      expect((await request(form)).status).toBe(200)
      expect(await (await inbox()).json()).toHaveLength(1)
    } finally { await restored.db.destroy() }
  } finally {
    await db.destroy()
    await rm(temp, { recursive: true, force: true })
  }
}, 20_000)
