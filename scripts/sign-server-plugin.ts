import { createHash, createPrivateKey, sign } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { serverPluginManifest } from '../packages/sdk/src/index'

const [, , source, keyFile] = process.argv
if (!source || !keyFile) throw new Error('Usage: pnpm exec tsx scripts/sign-server-plugin.ts <plugin directory> <private PEM file>')
const key = createPrivateKey(await readFile(keyFile))
if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected an Ed25519 signing key.')
const manifest = serverPluginManifest.parse(JSON.parse(await readFile(resolve(source, 'manifest.json'), 'utf8')))
const module = await readFile(resolve(source, 'server.mjs'), 'utf8')
if (module.length > 40_000) throw new Error('Server module exceeds the size limit.')
const payload = Buffer.from(JSON.stringify({ ...manifest, module }))
const envelope = JSON.stringify({ format: 3, payload: payload.toString('base64'), signature: sign(null, payload, key).toString('base64') }) + '\n'
if (payload.toString('base64').length > 60_000) throw new Error('Signed payload exceeds the size limit.')
const directory = resolve('plugins/r2/packages', manifest.id)
await mkdir(directory, { recursive: true })
const destination = resolve(directory, manifest.version + '.json')
const existing = await readFile(destination, 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error
  return undefined
})
if (existing !== undefined && existing !== envelope) throw new Error('Bump the release version before signing changed contents.')
if (existing === undefined) await writeFile(destination, envelope, { flag: 'wx' })

const path = resolve('plugins/r2/catalog-v3.json')
const prior = await readFile(path, 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error
  return readFile(resolve('plugins/r2/catalog-v2.json'), 'utf8')
})
const { id, name, version, description } = manifest
const catalog = JSON.parse(prior) as { releases: { id: string; name: string; version: string; description: string; sha256: string; server?: boolean }[] }
catalog.releases = [...catalog.releases.filter(release => release.id !== id),
  { id, name, version, description, server: true, sha256: createHash('sha256').update(envelope).digest('hex') }]
await writeFile(path, JSON.stringify(catalog, null, 2) + '\n')
