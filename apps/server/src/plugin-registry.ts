import { createHash } from 'node:crypto'
import { z } from 'zod'
import { compatiblePackage, remotePackageSchema, remoteRelease } from '../../../packages/sdk/src/index'

const catalogSchema = z.object({
  format: z.literal(1),
  releases: z.array(remoteRelease.extend({ sha256: z.string().regex(/^[a-f0-9]{64}$/) })).max(50)
}).refine(catalog => new Set(catalog.releases.map(release => release.id)).size === catalog.releases.length)

const origin = process.env.PLUGIN_REGISTRY_URL?.trim()
export const registryConfigured = !!origin
const maxBytes = 32_768

async function download(path: string, fallback?: string): Promise<Buffer> {
  const base = new URL(origin!)
  if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) throw new Error('Invalid registry URL')
  const response = await fetch(new URL(path, base.href.replace(/\/?$/, '/')), {
    signal: AbortSignal.timeout(4000),
    redirect: 'error'
  })
  if (response.status === 404 && fallback) return download(fallback)
  if (!response.ok || !response.body) throw new Error('Could not download plugin object')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) return Buffer.concat(chunks, length)
      length += value.byteLength
      if (length > maxBytes) throw new Error('Plugin object exceeds the size limit')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

export async function registryCatalog() {
  if (!origin) return []
  const bytes = await download('catalog-v2.json', 'catalog.json')
  return catalogSchema.parse(JSON.parse(bytes.toString())).releases
}

export async function downloadPlugin(id: string, catalog?: Awaited<ReturnType<typeof registryCatalog>>) {
  const entry = (catalog ?? await registryCatalog()).find(release => release.id === id)
  if (!entry) return undefined
  const bytes = await download(`packages/${entry.id}/${entry.version}.json`)
  if (createHash('sha256').update(bytes).digest('hex') !== entry.sha256) throw new Error('Plugin checksum mismatch')
  const pkg = remotePackageSchema.parse(JSON.parse(bytes.toString()))
  if (pkg.id !== entry.id || pkg.version !== entry.version || pkg.name !== entry.name || pkg.description !== entry.description) throw new Error('Plugin manifest mismatch')
  if (!compatiblePackage(pkg)) throw new Error('Plugin package is incompatible with this Bragbox version')
  return pkg
}
