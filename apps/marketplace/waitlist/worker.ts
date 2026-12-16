import { createHmac, timingSafeEqual } from 'node:crypto'
import type { D1Database } from '@cloudflare/workers-types'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'

type Bindings = { WAITLIST: D1Database; BRAGBOX_SIGNING_SECRET?: string }
const app = new Hono<{ Bindings: Bindings }>()
const operation = z.discriminatedUnion('action', [
  z.object({ release: z.literal('bragbox/launch-waitlist/1.0.0'), action: z.literal('join'), input: z.object({ email: z.email().max(254) }) }),
  z.object({ release: z.literal('bragbox/launch-waitlist/1.0.0'), action: z.literal('count'), input: z.strictObject({}) })
])
app.get('/', c => c.text('Bragbox Launch Waitlist integration'))
app.post('/webhook', bodyLimit({ maxSize: 8_192 }), async c => {
  if (!c.env.BRAGBOX_SIGNING_SECRET) return c.json({ error: 'Configure the Studio signing secret.' }, 503)
  const timestamp = c.req.header('X-Bragbox-Timestamp') ?? ''
  const signature = c.req.header('X-Bragbox-Signature') ?? ''
  if (!/^\d{10}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 || !/^[a-f0-9]{64}$/.test(signature))
    return c.json({ error: 'Invalid signature.' }, 401)
  const raw = await c.req.text()
  const expected = createHmac('sha256', c.env.BRAGBOX_SIGNING_SECRET).update(timestamp + '.' + raw).digest()
  if (!timingSafeEqual(Buffer.from(signature, 'hex'), expected)) return c.json({ error: 'Invalid signature.' }, 401)
  let payload: unknown
  try { payload = JSON.parse(raw) } catch { return c.json({ error: 'Invalid action payload.' }, 400) }
  const result = operation.safeParse(payload)
  if (!result.success) return c.json({ error: 'Invalid action payload.' }, 400)
  if (result.data.action === 'join') {
    await c.env.WAITLIST.prepare('INSERT OR IGNORE INTO signup (email, joined_at) VALUES (?, ?)')
      .bind(result.data.input.email.toLowerCase(), new Date().toISOString()).run()
    return c.json({ joined: true })
  }
  const row = await c.env.WAITLIST.prepare('SELECT COUNT(*) AS count FROM signup').first<{ count: number }>()
  return c.json({ count: row?.count ?? 0 })
})
export default app
