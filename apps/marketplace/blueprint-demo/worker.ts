import { createHmac, timingSafeEqual } from 'node:crypto'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'

const worker = new Hono<{ Bindings: { BRAGBOX_SIGNING_SECRET?: string; BRAGBOX_RELEASE?: string } }>()
const lookup = z.object({
  release: z.string(), action: z.literal('lookup'), input: z.strictObject({ sku: z.string().max(32) })
})
const inventory = new Map([
  ['SKU-100', { name: 'Canvas Tote', stock: 12 }],
  ['SKU-200', { name: 'Field Notebook', stock: 0 }]
])

worker.post('/webhook', bodyLimit({ maxSize: 8192 }), async c => {
  const { BRAGBOX_SIGNING_SECRET: secret, BRAGBOX_RELEASE: release } = c.env
  if (!secret || !release) return c.json({ error: 'Inventory integration is unavailable.' }, 503)
  const timestamp = c.req.header('X-Bragbox-Timestamp') ?? ''
  const signature = c.req.header('X-Bragbox-Signature') ?? ''
  if (!/^\d{10}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 || !/^[a-f0-9]{64}$/.test(signature)) {
    return c.json({ error: 'Invalid signature.' }, 401)
  }
  const raw = await c.req.text()
  const expected = createHmac('sha256', secret).update(timestamp + '.' + raw).digest()
  if (!timingSafeEqual(Buffer.from(signature, 'hex'), expected)) return c.json({ error: 'Invalid signature.' }, 401)
  let body: unknown
  try { body = JSON.parse(raw) } catch { return c.json({ error: 'Invalid payload.' }, 400) }
  const operation = lookup.safeParse(body)
  if (!operation.success || operation.data.release !== release) return c.json({ error: 'Invalid lookup.' }, 400)
  const item = inventory.get(operation.data.input.sku)
  return item ? c.json(item) : c.json({ error: 'SKU not found.' }, 404)
})

export default worker
