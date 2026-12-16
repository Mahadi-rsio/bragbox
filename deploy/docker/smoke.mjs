import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { once } from 'node:events'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer as netServer } from 'node:net'
import { resolve, join } from 'node:path'
import { chromium, expect } from '@playwright/test'

const image = process.argv[2] ?? 'bragbox-standalone-check'
const name = 'bragbox-acceptance-' + randomUUID().slice(0, 8)
const fixture = await mkdtemp(resolve('dist/docker-marketplace-'))
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const run = (file, ...args) => execFileSync(file, args, { stdio: 'ignore' })
let browser
let containerStarted = false
try {
  for (const path of ['design-pack', 'essential-blocks', 'contact-form'])
    run(process.execPath, `apps/marketplace/${path}/build.mjs`, 'bragbox')
  const input = new Map()
  for (const pack of ['design-pack', 'essential-blocks', 'contact-form']) {
    const artifact = JSON.parse(await readFile(`dist/marketplace-${pack}/submission.json`, 'utf8'))
    input.set(`bragbox/${artifact.manifest.package}/1.0.0`, artifact)
  }
  const keys = generateKeyPairSync('ed25519')
  const publicKey = keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
  const envelopes = new Map([...input].map(([id, { manifest }]) => {
    const bytes = Buffer.from(JSON.stringify(manifest))
    return [id, { payload: bytes.toString('base64'), signature: sign(null, bytes, keys.privateKey).toString('base64') }]
  }))
  const cert = join(fixture, 'ca.crt')
  const key = join(fixture, 'key.pem')
  run('openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1', '-keyout', key, '-out', cert)
  await writeFile(join(fixture, 'fixtures.json'), JSON.stringify({ input: [...input], envelopes: [...envelopes] }))
  await writeFile(join(fixture, 'registry.mjs'), `import { createServer } from 'node:https';
import { readFileSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
writeFileSync('/tmp/bragbox-fixture.pid', String(process.pid));
const data = JSON.parse(readFileSync('/fixtures/fixtures.json'));
const input = new Map(data.input);
const envelopes = new Map(data.envelopes);
createServer({ cert: readFileSync('/fixtures/ca.crt'), key: readFileSync('/fixtures/key.pem') }, (request, response) => {
  const path = request.url?.replace(/^\\/api\\/releases\\/?/, '');
  const release = path?.split('/').slice(0, 3).join('/');
  const artifact = input.get(release);
  if (path === '') response.end(JSON.stringify([...envelopes.values()]));
  else if (!artifact) { response.statusCode = 404; response.end(); }
  else if (path.endsWith('/bundle')) response.end(Buffer.from(artifact.bundle, 'base64'));
  else if (path.endsWith('/backend') && artifact.backend) response.end(Buffer.from(artifact.backend, 'base64'));
  else response.end(JSON.stringify(envelopes.get(release)));
}).listen(4443, '0.0.0.0');`)
  await chmod(fixture, 0o755)
  for (const filename of ['ca.crt', 'key.pem', 'fixtures.json', 'registry.mjs'])
    await chmod(join(fixture, filename), 0o644)
  const socket = netServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise(resolve => socket.close(resolve))
  const origin = `http://127.0.0.1:${port}`
  const bootstrap = 'standalone-docker-smoke-bootstrap'
  const secret = 'standalone-docker-smoke-authentication-secret'
  docker('run', '--detach', '--name', name, '--memory=512m', '--memory-swap=512m',
    '-p', `127.0.0.1:${port}:3000`, '-v', `${name}:/app/data`,
    '--mount', `type=bind,src=${fixture},dst=/fixtures,readonly`,
    '-e', 'NODE_EXTRA_CA_CERTS=/fixtures/ca.crt', '-e', `SITE_URL=${origin}`,
    '-e', 'MARKETPLACE_URL=https://127.0.0.1:4443', '-e', `MARKETPLACE_PUBLIC_KEY=${publicKey}`,
    '-e', `BETTER_AUTH_SECRET=${secret}`, '-e', `BOOTSTRAP_SECRET=${bootstrap}`, image)
  containerStarted = true
  async function health() {
    for (let i = 0; i < 60; i++) {
      if ((await fetch(origin + '/healthz').catch(() => undefined))?.ok) return
      await new Promise(resolve => setTimeout(resolve, 500))
    }
    throw Error('Studio container did not become healthy')
  }
  function mib(metric) { return Number(docker('exec', name, 'cat', `/sys/fs/cgroup/memory.${metric}`)) / 2 ** 20 }
  function rss(metric) {
    const status = docker('exec', name, 'cat', '/proc/1/status')
    return Number(status.match(new RegExp(`^${metric}:\\s+(\\d+)`, 'm'))?.[1]) / 1024
  }
  await health()
  const cgroupLimit = docker('exec', name, 'cat', '/sys/fs/cgroup/memory.max')
  const enforced = Number(cgroupLimit) === 512 * 2 ** 20
  if (!enforced && process.env.BRAGBOX_ALLOW_UNENFORCED_MEMORY !== '1') {
    throw Error(`Docker did not enforce the 512 MiB limit (memory.max=${cgroupLimit}). Use a host with delegated memory cgroups.`)
  }
  const idle = enforced ? mib('current') : rss('VmRSS')
  docker('exec', '-d', '--user', '0', name, 'node', '/fixtures/registry.mjs')
  for (let i = 0; i < 12; i++) {
    const ready = docker('exec', name, 'node', '-e', "fetch('https://127.0.0.1:4443/api/releases').then(r=>console.log(r.ok)).catch(e=>console.log(e.cause?.code))")
    if (ready === 'true') break
    if (i === 11) throw Error('Registry fixture unavailable: ' + ready)
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  let cookie = ''
  const api = async (path, method = 'GET', body, admin = false) => {
    const res = await fetch(origin + path, { method, headers: {
      Origin: origin, 'Content-Type': 'application/json', ...(admin ? { Cookie: cookie } : {})
    }, body: body === undefined ? undefined : JSON.stringify(body) })
    assert.ok(res.ok, `${path} HTTP ${res.status}: ${await res.clone().text()}`)
    return res
  }
  const credentials = { email: 'owner@example.test', password: 'standalone-docker-smoke-password' }
  await api('/api/install', 'POST', { ...credentials, token: bootstrap, name: 'Docker Studio', description: '', theme: 'default' })
  const login = await api('/api/auth/sign-in/email', 'POST', credentials)
  cookie = login.headers.getSetCookie().map(header => header.split(';')[0]).join('; ')
  for (const id of input.keys()) await api('/api/admin/marketplace/' + id, 'PUT', { action: 'install', approveBackend: true }, true)
  const created = await (await api('/api/admin/apps', 'POST', { title: 'Contact test', slug: 'contact', template: 'blank' }, true)).json()
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE })
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.context().addCookies(cookie.split('; ').map(pair => {
    const index = pair.indexOf('=')
    return { name: pair.slice(0, index), value: pair.slice(index + 1), url: origin }
  }))
  await page.goto(origin + '/admin')
  await page.getByRole('button', { name: 'Apps', exact: true }).click()
  await page.getByRole('button', { name: 'Edit app' }).click()
  await page.getByRole('button', { name: 'Add Contact Form', exact: true }).click()
  await page.getByRole('button', { name: 'Publish app', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'App published' })).toBeVisible()
  const app = await (await api('/api/admin/apps/' + created.id, 'GET', undefined, true)).json()
  const node = JSON.parse(app.live).screens[0].nodes.find(item => item.type.includes('/contact-form/'))
  assert.ok(node)
  await page.goto(origin + '/apps/contact/')
  const embedded = page.frameLocator('iframe[title="Contact Form"]')
  await embedded.getByLabel('Name').fill('Embedded visitor')
  await embedded.getByLabel('Email').fill('embedded@example.test')
  await embedded.getByLabel('Message').fill('Hello from the installed React form.')
  await embedded.getByRole('button', { name: 'Send message' }).click()
  await expect(embedded.getByRole('status')).toHaveText('Message sent.')
  const form = '/forms/contact/' + encodeURIComponent(node.id)
  await page.goto(origin + form)
  await page.getByLabel('Name').fill('Docker visitor')
  await page.getByLabel('Email').fill('visitor@example.test')
  await page.getByLabel('Message').fill('Hello from the Docker smoke test.')
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByRole('status')).toHaveText('Message sent.')
  const endpoint = '/api/public' + form
  const tickets = await Promise.all(Array.from({ length: 12 }, async () => (await (await api(endpoint)).json()).token))
  const latencies = await Promise.all(tickets.map(async token => {
    const start = performance.now()
    await api(endpoint, 'POST', { token, values: { name: 'Test', email: 'test@example.test', message: 'Concurrent submission' } })
    return performance.now() - start
  }))
  const inbox = '/api/admin/marketplace/bragbox/contact-form/1.0.0/inbox'
  assert.equal((await (await api(inbox, 'GET', undefined, true)).json()).length, 14)
  await page.goto(origin + '/admin?extension=bragbox%2Fcontact-form%2F1.0.0')
  await page.getByRole('button', { name: 'Open inbox' }).click()
  await expect(page.getByText('Hello from the Docker smoke test.', { exact: true })).toBeVisible()
  const peak = enforced ? mib('peak') : rss('VmHWM')
  if (enforced) assert.ok(peak <= 448, `Peak ${peak.toFixed(1)} MiB left less than 64 MiB of headroom`)
  const state = JSON.parse(docker('inspect', name))[0]
  assert.equal(state.State.OOMKilled, false)
  assert.equal(state.RestartCount, 0)
  docker('restart', name)
  await health()
  assert.equal((await (await api(inbox, 'GET', undefined, true)).json()).length, 14)
  const metric = enforced ? 'cgroup memory' : 'Studio process RSS (memory limit unenforced)'
  console.log(`Docker smoke passed. ${metric}: idle ${idle.toFixed(1)} MiB, peak ${peak.toFixed(1)} MiB. Slowest of 12 simultaneous submissions: ${Math.max(...latencies).toFixed(0)} ms.`)
} catch (error) {
  if (containerStarted) execFileSync('docker', ['logs', '--tail', '30', name], { stdio: 'inherit' })
  throw error
} finally {
  await browser?.close()
  if (containerStarted) {
    docker('stop', '--time', '2', name)
    docker('rm', name)
    docker('volume', 'rm', name)
  }
  await rm(fixture, { recursive: true, force: true })
}
