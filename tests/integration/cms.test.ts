import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { connectionInput } from '../../apps/server/src/plugin-connection'
import { availableBlocks, makeBlock } from '../../packages/sdk/src/index'

let server: ChildProcess
let directory: string
let base: string
let cookie = ''
let serverOutput = ''
const bootstrap = 'integration-bootstrap-code-unique'
const credentials = { email: 'owner@example.test', password: 'an-independent-password-123' }
const setup = { ...credentials, token: bootstrap, name: 'Acme Studio', description: 'Test website', theme: 'default', demo: true }
const draft = { title: 'First Post', slug: 'first-post', document: { schemaVersion: 1, blocks: [makeBlock('core/heading')] } }

async function request(path: string, method = 'GET', payload?: unknown, authenticated = false, origin = base) {
  return fetch(base + path, {
    method,
    headers: { Origin: origin, ...(payload ? { 'Content-Type': 'application/json' } : {}), ...(authenticated ? { Cookie: cookie } : {}) },
    body: payload ? JSON.stringify(payload) : undefined
  })
}

async function start() {
  server = spawn(process.execPath, ['--import', 'tsx', 'apps/server/src/index.tsx'], {
    env: {
      ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL ?? '',
      SQLITE_FILE: join(directory, 'cms.sqlite'), SITE_URL: base, PORT: new URL(base).port,
      BOOTSTRAP_SECRET: bootstrap, BETTER_AUTH_SECRET: 'integration-only-secret-with-over-32-characters'
    }, stdio: ['ignore', 'pipe', 'pipe']
  })
  server.stderr?.on('data', chunk => { serverOutput += chunk })
  server.stdout?.on('data', chunk => { serverOutput += chunk })
  for (let i = 0; i < 120; i++) {
    if (server.exitCode !== null) break
    if ((await request('/healthz').catch(() => undefined))?.ok) return
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error('Server failed to start: ' + serverOutput)
}

async function stop() {
  if (server && server.exitCode === null && server.signalCode === null) {
    server.kill()
    await once(server, 'exit')
  }
}

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'nova-test-'))
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const address = socket.address()
  if (!address || typeof address === 'string') throw new Error('Could not reserve a test port')
  base = 'http://127.0.0.1:' + address.port
  await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve()))
  await start()
}, 20_000)

afterAll(async () => {
  await stop()
  if (directory) await rm(directory, { recursive: true, force: true })
})

test('protects first run, preserves live revisions, and persists content through restart', async () => {
  expect((await request('/api/admin/dashboard')).status).toBe(401)
  expect((await request('/api/install', 'POST', { ...setup, token: 'incorrect' })).status).toBe(403)
  expect((await request('/api/install', 'POST', setup, false, 'https://untrusted.example')).status).toBe(403)
  const claims = await Promise.all([request('/api/install', 'POST', setup), request('/api/install', 'POST', setup)])
  expect(claims.filter(result => result.status === 201), serverOutput).toHaveLength(1)
  expect(claims.some(result => [404, 409].includes(result.status))).toBe(true)
  expect((await request('/api/install', 'POST', setup)).status).toBe(404)
  expect((await request('/api/auth/sign-up/email', 'POST', { ...credentials, name: 'New user' })).status).toBe(404)
  expect(await (await request('/')).text()).toContain('Make something worth sharing.')
  const login = await request('/api/auth/sign-in/email', 'POST', credentials)
  expect(login.status).toBe(200)
  cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  expect((await request('/api/admin/dashboard', 'GET', undefined, true)).status).toBe(200)
  expect((await request('/api/admin/plugins')).status).toBe(401)
  expect((await request('/api/admin/database')).status).toBe(401)
  const postgres = /^postgres(?:ql)?:/.test(process.env.TEST_DATABASE_URL ?? '')
  const databaseStatus = await (await request('/api/admin/database', 'GET', undefined, true)).json()
  expect(databaseStatus.postgres).toBe(postgres)
  if (postgres) expect(databaseStatus.connected).toBe(true)
  expect((await request('/api/admin/plugin-connection')).status).toBe(401)
  expect((await request('/api/admin/plugins/contact-form', 'PUT', { action: 'install' }, true)).status).toBe(409)
  for (const id of ['newsletter-signup', 'feedback-collection']) {
    expect((await request(`/api/admin/${id}/inbox`)).status).toBe(401)
    expect((await request(`/api/admin/plugins/${id}`, 'PUT', { action: 'install' }, true)).status).toBe(409)
  }
  const plugin = '/api/admin/plugins/announcement'
  expect((await request(plugin, 'PUT', { action: 'install' }, true)).status).toBe(200)
  const announcement = makeBlock('announcement/bar', availableBlocks(['announcement']))
  announcement.props.message = 'Published plugin announcement'
  draft.document.blocks.push(announcement)
  const newPlugins = [
    { id: 'business-hours', blockType: 'business-hours/schedule', values: { Monday: 'By appointment' } },
    { id: 'feature-cards', blockType: 'feature-cards/grid', values: { firstTitle: 'Free consultations', firstLink: '/consultations', thirdTitle: '', thirdText: '' } },
    { id: 'testimonial', blockType: 'testimonial/quote', values: { quote: 'Scheduling was easy.', name: 'Sample customer' } }
  ]
  for (const extension of newPlugins) {
    expect((await request('/api/admin/plugins/' + extension.id, 'PUT', { action: 'install' }, true)).status).toBe(200)
    const block = makeBlock(extension.blockType, availableBlocks([extension.id]))
    Object.assign(block.props, extension.values)
    draft.document.blocks.push(block)
  }
  const created = await request('/api/admin/content', 'POST', { kind: 'post', title: 'First Post' }, true)
  expect(created.status).toBe(201)
  const { id } = await created.json()
  const endpoint = '/api/admin/content/' + id
  expect((await request('/blog/first-post')).status).toBe(404)
  const published = await request(endpoint, 'PUT', { ...draft, version: 1, action: 'publish' }, true)
  expect(published.status).toBe(200)
  expect(await (await request('/blog/first-post')).text()).toContain('First Post')
  const liveHtml = await (await request('/blog/first-post')).text()
  expect(liveHtml).toContain('Published plugin announcement')
  expect(liveHtml).toContain('By appointment')
  expect(liveHtml).toContain('href="/consultations">Free consultations</a>')
  expect(liveHtml).not.toContain('Our work')
  expect(liveHtml).toContain('Scheduling was easy.')
  expect(liveHtml).toContain('Sample customer')
  expect((await request(plugin, 'PUT', { action: 'disable' }, true)).status).toBe(200)
  expect(await (await request('/blog/first-post')).text()).not.toContain('Published plugin announcement')
  expect((await request(plugin, 'PUT', { action: 'uninstall' }, true)).status).toBe(200)
  expect((await request(plugin, 'PUT', { action: 'install' }, true)).status).toBe(200)
  const saved = await request(endpoint, 'PUT', { ...draft, title: 'Private change', version: 2, action: 'save' }, true)
  expect(saved.status).toBe(200)
  expect((await request(endpoint, 'PUT', { ...draft, version: 2, action: 'publish' }, true)).status).toBe(409)
  expect(await (await request('/blog/first-post')).text()).not.toContain('Private change')
  const revisions = await (await request(endpoint + '/revisions', 'GET', undefined, true)).json()
  expect(revisions.map((item: { version: number }) => item.version)).toEqual([3, 2])
  await stop()
  await start()
  expect(await (await request('/blog/first-post')).text()).toContain('First Post')
  expect(await (await request('/blog/first-post')).text()).toContain('Published plugin announcement')
  expect((await (await request(endpoint, 'GET', undefined, true)).json()).title).toBe('Private change')
  expect((await request(endpoint, 'PUT', { ...draft, version: 3, action: 'unpublish' }, true)).status).toBe(200)
  expect((await request('/blog/first-post')).status).toBe(404)
  expect((await request(endpoint, 'DELETE', { version: 4 }, true)).status).toBe(200)
  expect((await request('/api/auth/sign-out', 'POST', {}, true)).status).toBe(200)
  expect((await request('/api/admin/dashboard', 'GET', undefined, true)).status).toBe(401)
}, 25_000)

test('accepts Neon connection options without allowing unsafe query options', () => {
  const url = 'postgresql://user:example@ep-example.neon.tech/neondb?sslmode=require&channel_binding=require'
  expect(connectionInput.safeParse({ url }).success).toBe(true)
  expect(connectionInput.safeParse({ url: url + '&sslkey=/private-key' }).success).toBe(false)
  expect(connectionInput.safeParse({ url: url.replace('sslmode=require', 'sslmode=disable') }).success).toBe(false)
})
