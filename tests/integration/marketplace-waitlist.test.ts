import { createHmac } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { D1Database } from '@cloudflare/workers-types'
import { Miniflare } from 'miniflare'
import { expect, test } from 'vitest'
import waitlist from '../../apps/marketplace/waitlist/worker'

test('the external waitlist verifies signed actions and counts a repeated signup once', async () => {
  const runtime = new Miniflare({ script: 'export default {}', modules: true, d1Databases: ['WAITLIST'] })
  try {
    const db = await runtime.getD1Database('WAITLIST') as unknown as D1Database
    await db.prepare(await readFile('apps/marketplace/waitlist/schema.sql', 'utf8')).run()
    const secret = 'example-signing-secret'
    const timestamp = Math.floor(Date.now() / 1000).toString()
    const execute = (action: string, input: object, key = secret) => {
      const body = JSON.stringify({ release: 'bragbox/launch-waitlist/1.0.0', action, input })
      const signature = createHmac('sha256', key).update(timestamp + '.' + body).digest('hex')
      return waitlist.request('/webhook', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Bragbox-Timestamp': timestamp, 'X-Bragbox-Signature': signature }, body
      }, { WAITLIST: db, BRAGBOX_SIGNING_SECRET: secret })
    }
    expect((await execute('join', { email: 'test@example.net' }, 'wrong')).status).toBe(401)
    expect(await (await execute('join', { email: 'test@example.net' })).json()).toEqual({ joined: true })
    expect(await (await execute('join', { email: 'TEST@example.net' })).json()).toEqual({ joined: true })
    expect(await (await execute('count', {})).json()).toEqual({ count: 1 })
  } finally {
    await runtime.dispose()
  }
})
