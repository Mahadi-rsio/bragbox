import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { coreReleaseId, nativeDefinitions, pluginCatalog, remotePackageSchema } from '../packages/sdk/src/index'

const root = resolve('plugins/r2')
const core = { id: coreReleaseId, version: '1.0.0', name: 'Core blocks', description: 'The standard set of built-in Bragbox blocks.' }
const releases = []
for (const { id, version, name, description } of [core, ...pluginCatalog]) {
  const blocks = nativeDefinitions(id).map(({ name, label, version, fields }) => ({ name, label, version, fields }))
  const pkg = remotePackageSchema.parse({ id, version, name, description, format: 2, blocks })
  const path = resolve(root, 'packages', id, version + '.json')
  const bytes = JSON.stringify(pkg, null, 2) + '\n'
  await mkdir(dirname(path), { recursive: true })
  const previous = await readFile(path, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error
    return undefined
  })
  if (previous !== undefined && previous !== bytes) throw new Error(`Release already exists. Bump the version for ${id}.`)
  if (previous === undefined) await writeFile(path, bytes)
  releases.push({ id, version, name, description, sha256: createHash('sha256').update(bytes).digest('hex') })
}
const existing = JSON.parse(await readFile(resolve(root, 'catalog-v2.json'), 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error
  return readFile(resolve(root, 'catalog.json'), 'utf8')
})) as { releases: { id: string }[] }
const external = existing.releases.filter(release => !releases.some(item => item.id === release.id))
await writeFile(resolve(root, 'catalog-v2.json'), JSON.stringify({ format: 1, releases: [...external, ...releases] }, null, 2) + '\n')

for (const name of ['catalog-v3.json', 'catalog-v4.json']) {
  const path = resolve(root, name)
  const signedCatalog = await readFile(path, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error
    return undefined
  })
  if (signedCatalog) {
    const { releases: signed } = JSON.parse(signedCatalog) as { releases: { id: string; server?: boolean }[] }
    await writeFile(path, JSON.stringify({ format: 1, releases: [...external, ...releases, ...signed.filter(item => item.server)] }, null, 2) + '\n')
  }
}
