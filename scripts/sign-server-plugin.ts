import { createHash, createPrivateKey, sign } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { serverPluginManifest } from '../packages/sdk/src/index'

const [, , source, keyFile] = process.argv
if (!source || !keyFile) throw new Error('Usage: pnpm exec tsx scripts/sign-server-plugin.ts <plugin directory> <private PEM file>')
const key = createPrivateKey(await readFile(keyFile))
if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected an Ed25519 signing key.')
const manifest = serverPluginManifest.parse(JSON.parse(await readFile(resolve(source, 'manifest.json'), 'utf8')))
const moduleBytes = await readFile(resolve(source, 'server.mjs'))
if (!moduleBytes.length || moduleBytes.length > 40_000) throw new Error('Invalid server module size.')
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
const payload = Buffer.from(JSON.stringify({ ...manifest, moduleSha256: digest(moduleBytes) }))
const envelope = JSON.stringify({ format: 3, payload: payload.toString('base64'), signature: sign(null, payload, key).toString('base64') }) + '\n'
const directory = resolve('plugins/r2/packages', manifest.id)
const artifactDir = resolve(directory, manifest.version)
await mkdir(artifactDir, { recursive: true })

for (const [path, bytes] of [
  [resolve(directory, manifest.version + '.json'), Buffer.from(envelope)],
  [resolve(artifactDir, 'server.mjs'), moduleBytes]
] as const) {
  const existing = await readFile(path).catch(error => {
    if (error.code !== 'ENOENT') throw error
    return undefined
  })
  if (existing && !existing.equals(bytes)) throw new Error('Bump the release version before signing changed contents.')
  if (!existing) await writeFile(path, bytes, { flag: 'wx' })
}

const path = resolve('plugins/r2/catalog-v4.json')
const prior = await readFile(path, 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error
  return readFile(resolve('plugins/r2/catalog-v3.json'), 'utf8')
})
const { id, name, version, description } = manifest
const catalog = JSON.parse(prior) as { releases: { id: string; name: string; version: string; description: string; sha256: string; server?: boolean }[] }
catalog.releases = [...catalog.releases.filter(release => release.id !== id),
  { id, name, version, description, server: true, sha256: digest(envelope) }]
await writeFile(path, JSON.stringify(catalog, null, 2) + '\n')
