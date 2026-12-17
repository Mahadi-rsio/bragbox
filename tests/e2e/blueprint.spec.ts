import { expect, test } from '@playwright/test'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { getMigrations } from 'better-auth/db/migration'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Hono } from 'hono'
import { createApp } from '../../apps/server/src/app'
import { localMarketplace } from '../../apps/server/src/local-marketplace'
import inventory from '../../apps/marketplace/blueprint-demo/worker'
import { connect, migrate } from '../../packages/database/src/index'
import type { Application } from '../../packages/sdk/src/application'

test('wires Marketplace blocks and a signed integration in a published Blueprint', async ({ page }) => {
  test.setTimeout(60_000)
  page.setDefaultTimeout(8000)
  await mkdir('test-results', { recursive: true })
  const directory = await mkdtemp(join('test-results', 'blueprint-'))
  const file = join(directory, 'studio.sqlite')
  const { db, type } = connect(undefined, file)
  let web = new Hono()
  const server = serve({ fetch: request => web.fetch(request), port: 0, hostname: '127.0.0.1' })
  const nativeFetch = globalThis.fetch
  try {
    if (!server.listening) await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing test server address.')
    const baseURL = new URL(`http://127.0.0.1:${address.port}`)
    const secret = 'blueprint-test-auth-key-at-least-32-chars'
    const bootstrap = 'blueprint-test-bootstrap-secret'
    const endpoint = 'https://inventory.example.com/webhook'
    const integration = 'demo/inventory-demo/1.0.0'
    const blockPack = 'demo/inventory-blocks/1.0.0'
    const html = await readFile('apps/marketplace/blueprint-demo/blocks.html', 'utf8')
    const identity = { publisher: 'demo', version: '1.0.0', description: '' }
    const manifests = new Map<string, unknown>([
      [blockPack, { ...identity, format: 1, package: 'inventory-blocks', name: 'Inventory Blocks',
        sha256: createHash('sha256').update(html).digest('hex'), blocks: [
          { id: 'sku-lookup', label: 'SKU Lookup', fields: {}, blueprint: { events: { submitted: { sku: 'string' } } } },
          { id: 'inventory-result', label: 'Inventory Result', fields: {},
            blueprint: { inputs: { name: 'string', stock: 'number', error: 'string' } } }
        ] }],
      [integration, { ...identity, format: 2, package: 'inventory-demo', name: 'Demo Inventory', endpoint,
        actions: { lookup: { input: { sku: 'string' }, output: { name: 'string', stock: 'number' } } } }]
    ])
    const keys = generateKeyPairSync('ed25519')
    const catalog = {
      async fetch(request: Request) {
        const path = new URL(request.url).pathname.replace('/api/releases/', '')
        if (path === blockPack + '/bundle') return new Response(html)
        const manifest = manifests.get(path)
        if (!manifest) return new Response(null, { status: 404 })
        const payload = Buffer.from(JSON.stringify(manifest))
        return Response.json({ payload: payload.toString('base64'), signature: sign(null, payload, keys.privateKey).toString('base64') })
      }
    }
    await migrate(db)
    await (await getMigrations({ database: { db, type }, secret, baseURL: baseURL.origin, emailAndPassword: { enabled: true } })).runMigrations()
    web = createApp({ db, type, secret, bootstrap, baseURL, media: new Hono(),
      marketplaceOrigin: 'https://market.example', marketplaceService: catalog,
      marketplaceKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
      marketplaceStorage: localMarketplace(file, join(directory, 'marketplace'), async () => undefined, false) }).app
    web.use('/assets/*', serveStatic({ root: 'dist/admin' }))
    web.get('/admin/*', async c => c.html(await readFile('dist/admin/index.html', 'utf8')))
    web.get('/apps/:slug/*', async c => c.html(await readFile('dist/admin/index.html', 'utf8')))

    const headers = { Origin: baseURL.origin }
    const url = (path: string) => new URL(path, baseURL).href
    const credentials = { email: 'blueprint@example.test', password: 'blueprint-test-password' }
    const post = (path: string, data: unknown) => page.request.post(url(path), { headers, data })
    expect((await post('/api/install', { ...credentials, token: bootstrap, name: 'Blueprint Studio', description: '', theme: 'default' })).status()).toBe(201)
    expect((await post('/api/auth/sign-in/email', credentials)).ok()).toBeTruthy()
    for (const release of manifests.keys()) {
      expect((await page.request.put(url('/api/admin/marketplace/' + release), { headers, data: { action: 'install' } })).ok()).toBeTruthy()
    }
    const keyResponse = await page.request.get(url('/api/admin/marketplace/' + integration + '/signing-secret'))
    expect(keyResponse.ok()).toBeTruthy()
    const { secret: signingSecret } = await keyResponse.json() as { secret: string }
    let calls = 0
    globalThis.fetch = (request, init) => {
      if (request instanceof Request && request.url === endpoint) {
        calls++
        return Promise.resolve(inventory.fetch(request, { BRAGBOX_RELEASE: integration, BRAGBOX_SIGNING_SECRET: signingSecret }))
      }
      return nativeFetch(request, init)
    }
    const { id } = await (await post('/api/admin/apps', { title: 'Inventory Demo', slug: 'inventory-demo', template: 'blank' })).json()
    const draftPath = url('/api/admin/apps/' + id)
    const entry = await (await page.request.get(draftPath)).json() as { version: number; draft: string }
    const document = JSON.parse(entry.draft) as Application
    document.screens[0].nodes = [
      { id: 'lookup-block', type: 'market:' + blockPack + '/sku-lookup', props: {} },
      { id: 'result-block', type: 'market:' + blockPack + '/inventory-result', props: {} }
    ]
    expect((await page.request.put(draftPath, { headers, data: { version: entry.version, publish: false, document } })).ok()).toBeTruthy()

    async function openBlueprint(addState = false) {
      await page.goto(url('/admin'))
      await page.getByRole('button', { name: 'Apps', exact: true }).click()
      await page.getByRole('button', { name: 'Edit app', exact: true }).click()
      await page.getByRole('button', { name: 'Logic', exact: true }).click()
      if (addState) {
        await page.getByRole('button', { name: 'State', exact: true }).click()
        await page.getByLabel('Variable key').fill('SKU')
        await page.getByLabel('Initial value').fill('100')
        await page.getByRole('button', { name: 'Add state variable' }).click()
        await expect(page.getByText('sku · screen · 100', { exact: true })).toBeVisible()
      }
      await page.getByRole('button', { name: 'Blueprint', exact: true }).click()
    }
    await openBlueprint(true)
    for (const label of ['SKU Lookup · lookup-block', 'Inventory Result · result-block', 'Demo Inventory · lookup', 'sku', 'Set sku']) {
      await page.getByLabel('Add node').selectOption({ label })
      await page.getByRole('button', { name: 'Add', exact: true }).click()
    }
    const connectPins = async (output: string, input: string) => {
      await page.getByRole('button', { name: output, exact: true }).click()
      await page.getByRole('button', { name: input, exact: true }).click()
    }
    await page.getByRole('button', { name: 'SKU Lookup output submitted, execution' })
      .dragTo(page.getByRole('button', { name: 'Set sku input run, execution' }))
    await connectPins('SKU Lookup output submitted.sku, string', 'Set sku input value, string')
    await connectPins('Set sku output done, execution', 'Demo Inventory · lookup input run, execution')
    await connectPins('sku output value, string', 'Demo Inventory · lookup input input.sku, string')
    await connectPins('Demo Inventory · lookup output output.name, string', 'Inventory Result input name, string')
    await connectPins('Demo Inventory · lookup output output.stock, number', 'Inventory Result input stock, number')
    await connectPins('Demo Inventory · lookup output error, string', 'Inventory Result input error, string')
    await expect(page.getByRole('list', { name: 'Connections' }).getByRole('listitem')).toHaveCount(7)
    await expect(page.getByRole('list', { name: 'Blueprint validation' })).toHaveCount(0)
    await expect.poll(async () => {
      const saved = await (await page.request.get(draftPath)).json()
      return JSON.parse(saved.draft).screens[0].blueprint?.edges.length
    }).toBe(7)
    await openBlueprint()
    await expect(page.getByRole('list', { name: 'Connections' }).getByRole('listitem')).toHaveCount(7)
    await page.getByRole('button', { name: 'Publish app' }).click()
    await expect(page.getByText('App published', { exact: true })).toBeVisible()

    const latest = await (await page.request.get(draftPath)).json()
    const published = JSON.parse(latest.live) as Application
    const integrationNode = published.screens[0].blueprint?.nodes.find(node => node.kind === 'integration')
    const invocation = { screen: '/', node: integrationNode?.id, values: { sku: 'SKU-100' } }
    expect((await post('/api/apps/inventory-demo/blueprint', invocation)).status()).toBe(401)
    expect((await post('/api/apps/inventory-demo/auth/sign-in/email', credentials)).ok()).toBeTruthy()
    expect((await post('/api/apps/inventory-demo/blueprint', { ...invocation, values: { sku: 100 } })).status()).toBe(422)
    const member = await page.context().browser()!.newContext()
    try {
      const invitation = await post('/api/admin/apps/' + id + '/invites', { email: 'member@example.test', role: 'member' })
      const { url: link } = await invitation.json() as { url: string }
      const token = new URL(link, baseURL).searchParams.get('invite')
      const password = 'blueprint-member-password'
      expect((await member.request.post(url('/api/apps/inventory-demo/invite'),
        { headers, data: { token, name: 'Member', password } })).ok()).toBeTruthy()
      expect((await member.request.post(url('/api/apps/inventory-demo/auth/sign-in/email'),
        { headers, data: { email: 'member@example.test', password } })).ok()).toBeTruthy()
      expect((await member.request.post(url('/api/apps/inventory-demo/blueprint'), { headers, data: invocation })).status()).toBe(403)
    } finally { await member.close() }
    expect(calls).toBe(0)

    await page.goto(url('/apps/inventory-demo/'))
    const picker = page.frameLocator('iframe[title="SKU Lookup"]')
    const result = page.frameLocator('iframe[title="Inventory Result"]')
    await picker.getByRole('button', { name: 'Look up stock' }).click()
    await expect(result.getByRole('status')).toHaveText('Canvas Tote · 12 in stock')
    await picker.getByLabel('SKU').fill('MISSING')
    await picker.getByRole('button', { name: 'Look up stock' }).click()
    await expect(result.getByRole('alert')).toHaveText('The integration failed.')
    await expect(result.getByRole('status')).toBeEmpty()
    expect(calls).toBe(2)
    expect((await page.request.put(url('/api/admin/marketplace/' + integration),
      { headers, data: { action: 'disable' } })).ok()).toBeTruthy()
    const unavailable = await page.request.put(draftPath,
      { headers, data: { version: latest.version, publish: true, document: published } })
    expect(unavailable.status()).toBe(422)
    expect((await unavailable.json()).error).toContain('unavailable block, state variable or integration')
  } finally {
    globalThis.fetch = nativeFetch
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    await db.destroy()
    await rm(directory, { recursive: true, force: true })
  }
})
