import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Hono } from 'hono'
import sharp from 'sharp'

const directory = process.env.MEDIA_DIR ?? 'data/media'
const valid = /^[0-9a-f-]{36}-[a-z0-9_-]{1,64}\.webp$/
export const media = new Hono()

media.get('/api/admin/media', async c => {
  await mkdir(directory, { recursive: true })
  return c.json((await readdir(directory)).filter(name => valid.test(name)))
})

media.post('/api/admin/media', async c => {
  const input = Buffer.from(await c.req.arrayBuffer())
  const image = sharp(input, { limitInputPixels: 32_000_000 })
  const metadata = await image.metadata().catch(() => null)
  if (!metadata || !['jpeg', 'png', 'webp'].includes(metadata.format) || (metadata.pages ?? 1) > 1)
    return c.json({ error: 'Choose a still JPEG, PNG or WebP up to 32 megapixels.' }, 400)
  const output = await image.rotate().resize({ width: 2560, height: 2560, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 85 }).toBuffer().catch(() => null)
  if (!output) return c.json({ error: 'Could not decode this image.' }, 400)
  const label = (c.req.query('name') ?? '').toLowerCase().replace(/\.[^.]+$/, '').replace(/[^a-z0-9_-]+/g, '-').slice(0, 64)
  const name = randomUUID() + '-' + (label || 'image') + '.webp'
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, name), output, { flag: 'wx' })
  return c.json(name, 201)
})

media.get('/media/:name', async c => {
  const name = c.req.param('name')
  if (!valid.test(name)) return c.notFound()
  const bytes = await readFile(join(directory, name)).catch(() => null)
  if (!bytes) return c.notFound()
  return c.body(new Uint8Array(bytes), 200, {
    'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=31536000, immutable'
  })
})
