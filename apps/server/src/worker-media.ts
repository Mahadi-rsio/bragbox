import type { R2Bucket } from '@cloudflare/workers-types'
import { Hono } from 'hono'

const namePattern = /^[0-9a-f-]{36}-[a-z0-9_-]{1,64}\.(jpeg|png|webp)$/
const prefix = 'media/'

export function workerMedia(bucket: R2Bucket) {
  const app = new Hono()
  app.get('/api/admin/media', async c => {
    const files = await bucket.list({ prefix, limit: 1000 })
    return c.json(files.objects.map(object => object.key.slice(prefix.length)).filter(name => namePattern.test(name)).reverse())
  })
  app.post('/api/admin/media', async c => {
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    const signature = new TextDecoder().decode(bytes.subarray(0, 12))
    const format = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 ? 'jpeg'
      : bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71 &&
        bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10 ? 'png'
      : signature.startsWith('RIFF') && signature.endsWith('WEBP') ? 'webp' : undefined
    if (!format) return c.json({ error: 'Choose a JPEG, PNG or WebP image.' }, 400)
    const label = (c.req.query('name') ?? '').toLowerCase().replace(/\.[^.]+$/, '').replace(/[^a-z0-9_-]+/g, '-').slice(0, 64)
    const name = `${crypto.randomUUID()}-${label || 'image'}.${format}`
    await bucket.put(prefix + name, bytes, { httpMetadata: { contentType: `image/${format}` } })
    return c.json(name, 201)
  })
  app.get('/media/:name', async c => {
    const name = c.req.param('name')
    const match = namePattern.exec(name)
    if (!match) return c.notFound()
    const object = await bucket.get(prefix + name)
    if (!object) return c.notFound()
    return new Response(await object.arrayBuffer(), { headers: {
      'Content-Type': `image/${match[1]}`, 'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff', ETag: object.httpEtag
    } })
  })
  return app
}
