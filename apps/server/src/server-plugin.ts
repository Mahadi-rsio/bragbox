import { createHash, createPublicKey, verify } from 'node:crypto'
import { Hono } from 'hono'
import type { Kysely } from 'kysely'
import { Migrator, type Migration } from 'kysely/migration'
import { z } from 'zod'
import { serverPluginManifest } from '../../../packages/sdk/src/index'

export const signedEnvelope = z.object({
  format: z.literal(3),
  payload: z.base64().max(60_000),
  signature: z.base64().length(88)
}).strict()
export const installedEnvelope = signedEnvelope.extend({ artifact: z.base64().max(53_336).optional() })
export type SignedEnvelope = z.infer<typeof installedEnvelope>
const signedPayload = z.union([
  serverPluginManifest.extend({ module: z.string().min(1).max(40_000) }).strict(),
  serverPluginManifest.extend({ moduleSha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict()
])
type RouteContext = { db: Kysely<never>; siteId: string; publicRoutes: Hono; adminRoutes: Hono }
type ExtensionModule = { migrations: Record<string, Migration>; register: (context: RouteContext) => void
  appActions?: Record<string, (input: { appId: string; user: { id: string; email: string }; input: unknown }) => Promise<unknown>>
}

const publicKeys = (process.env.PLUGIN_SIGNING_PUBLIC_KEYS ?? '').split(',').filter(Boolean).map(encoded => {
  const key = createPublicKey({ key: Buffer.from(encoded.trim(), 'base64'), format: 'der', type: 'spki' })
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Plugin signing keys must use Ed25519.')
  return key
})

export function verifyPlugin(envelope: SignedEnvelope) {
  const bytes = Buffer.from(envelope.payload, 'base64')
  if (!publicKeys.some(key => verify(null, bytes, key, Buffer.from(envelope.signature, 'base64')))) {
    throw new Error('Plugin signature does not match a trusted publisher key.')
  }
  return signedPayload.parse(JSON.parse(bytes.toString('utf8')))
}

export function verifyModule(payload: ReturnType<typeof verifyPlugin>, artifact?: Buffer): Buffer {
  if ('module' in payload) return Buffer.from(payload.module, 'utf8')
  if (!artifact?.length || artifact.length > 40_000 || createHash('sha256').update(artifact).digest('hex') !== payload.moduleSha256) {
    throw new Error('Server module checksum mismatch.')
  }
  return artifact
}

export async function loadServerPlugin(envelope: SignedEnvelope, load: (id: string, bytes: Buffer) => Promise<unknown>) {
  const payload = verifyPlugin(envelope)
  const moduleBytes = verifyModule(payload, envelope.artifact ? Buffer.from(envelope.artifact, 'base64') : undefined)
  const loaded = await load(payload.id, moduleBytes) as ExtensionModule | undefined
  if (!loaded || typeof loaded.register !== 'function' || !loaded.migrations || typeof loaded.migrations !== 'object' ||
      Object.values(loaded.migrations).some(migration => typeof migration?.up !== 'function')) {
    throw new Error('Invalid server plugin exports.')
  }
  return { payload, loaded }
}

export async function migrateServerPlugin(db: Kysely<never>, plugin: Awaited<ReturnType<typeof loadServerPlugin>>) {
  const namespace = createHash('sha256').update(plugin.payload.id).digest('hex').slice(0, 16)
  const { error } = await new Migrator({
    db,
    migrationTableName: `nova_ext_${namespace}_migrations`,
    migrationLockTableName: `nova_ext_${namespace}_lock`,
    provider: { async getMigrations() { return plugin.loaded.migrations } }
  }).migrateToLatest()
  if (error) throw error
}
