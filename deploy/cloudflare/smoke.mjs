import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { Miniflare } from 'miniflare'

const origin = 'http://localhost'
const bootstrap = 'bragbox-local-worker-setup-key'
const runtime = new Miniflare({
  modules: [{ type: 'ESModule', path: 'dist/worker.mjs' }],
  compatibilityDate: '2026-08-06', compatibilityFlags: ['nodejs_compat'],
  d1Databases: ['DB'], r2Buckets: ['MEDIA'],
  assets: { directory: 'dist/admin', binding: 'ASSETS', routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true }, assetConfig: { html_handling: 'none' } },
  bindings: { BETTER_AUTH_SECRET: 'dev-only-bragbox-worker-key-at-least-32', BOOTSTRAP_SECRET: bootstrap }
})

try {
  const database = await runtime.getD1Database('DB')
  const directory = 'deploy/cloudflare/migrations'
  for (const file of (await readdir(directory)).filter(name => name.endsWith('.sql')).sort()) {
    const schema = await readFile(`${directory}/${file}`, 'utf8')
    await database.batch(schema.split(';').map(sql => sql.trim()).filter(Boolean).map(sql => database.prepare(sql)))
  }
  let cookie
  async function request(path, status, method = 'GET', body, contentType = 'application/json', credentials = cookie) {
    const headers = { Origin: origin }
    if (credentials) headers.Cookie = credentials
    if (body !== undefined) headers['Content-Type'] = contentType
    const response = await runtime.dispatchFetch(origin + path, {
      method, headers, body: contentType === 'application/json' ? JSON.stringify(body) : body
    })
    assert.equal(response.status, status, JSON.stringify({ path, body: await response.clone().text() }))
    return response
  }
  const credentials = { email: 'worker@example.test', password: 'worker-test-password' }
  await request('/healthz', 200)
  assert.match(await (await request('/admin', 200)).text(), /id="root"/)
  await request('/api/admin/apps', 401)
  const installation = { ...credentials, name: 'Worker Studio', description: '', theme: 'default', token: bootstrap }
  await request('/api/install', 201, 'POST', installation)
  await request('/api/install', 404, 'POST', installation)
  const signIn = await request('/api/auth/sign-in/email', 200, 'POST', credentials)
  cookie = signIn.headers.get('set-cookie').split(';')[0]
  const incompatibleNeon = await request('/api/admin/plugin-connection/test', 422, 'POST', {
    url: 'postgresql://example:example@neon.example.test/example?sslmode=require&channel_binding=require'
  })
  assert.match((await incompatibleNeon.json()).error, /sslmode=verify-full/)
  const entry = await (await request('/api/admin/apps', 201, 'POST', { title: 'Starter', slug: 'starter', template: 'blank' })).json()
  const draft = await (await request('/api/admin/apps/' + entry.id, 200)).json()
  const document = JSON.parse(draft.draft)
  document.screens[0].nodes = [{ id: 'heading-1', type: 'Heading', props: { text: 'Published on Workers' } }]
  const publish = { version: draft.version, document, publish: true }
  await request('/api/admin/apps/' + entry.id, 200, 'PUT', publish)
  await request('/api/admin/apps/' + entry.id, 409, 'PUT', publish)
  assert.match(await (await request('/apps/starter/', 200)).text(), /id="root"/)
  const live = await (await request('/api/apps/starter', 200)).json()
  assert.equal(live.document.screens[0].nodes[0].props.text, 'Published on Workers')
  assert.equal(live.role, 'guest')
  const invite = await (await request('/api/admin/apps/' + entry.id + '/invites', 201, 'POST', {
    email: 'member@example.test', role: 'member'
  })).json()
  const token = new URL(invite.url, origin).searchParams.get('invite')
  const member = { email: 'member@example.test', password: 'worker-member-password' }
  await request('/api/apps/starter/invite', 200, 'POST', { token, name: 'Member', password: member.password }, 'application/json', null)
  await request('/api/apps/starter/invite', 404, 'POST', { token }, 'application/json', null)
  const memberSignIn = await request('/api/apps/starter/auth/sign-in/email', 200, 'POST', member, 'application/json', null)
  const memberCookie = memberSignIn.headers.get('set-cookie').split(';')[0]
  await request('/api/apps/starter', 200, 'GET', undefined, 'application/json', memberCookie)
  await request('/api/admin/apps', 401, 'GET', undefined, 'application/json', memberCookie)
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP2kAAAAASUVORK5CYII=', 'base64')
  const name = await (await request('/api/admin/media?name=example.png', 201, 'POST', image, 'application/octet-stream')).json()
  const uploaded = await request('/media/' + name, 200)
  assert.equal(uploaded.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await uploaded.arrayBuffer()), image)
  console.log('Workers smoke test passed (D1, login, publish, R2).')
} finally {
  await runtime.dispose()
}
