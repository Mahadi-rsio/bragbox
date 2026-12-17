import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

export async function inventorySubmissions(publisher, endpoint) {
  if (!/^[a-z][a-z0-9-]{0,23}$/.test(publisher) || new URL(endpoint).protocol !== 'https:') {
    throw new Error('Pass a Marketplace publisher namespace and an HTTPS integration endpoint.')
  }
  const bundle = await readFile(new URL('./blocks.html', import.meta.url))
  const identity = { publisher, version: '1.0.0' }
  return {
    blocks: {
      manifest: {
        ...identity, format: 1, package: 'inventory-blocks', name: 'Inventory blocks',
        description: 'SKU lookup and result blocks for Blueprint.',
        sha256: createHash('sha256').update(bundle).digest('hex'),
        blocks: [
          { id: 'sku-lookup', label: 'SKU Lookup', fields: {}, blueprint: { inputs: {}, events: { submitted: { sku: 'string' } } } },
          { id: 'inventory-result', label: 'Inventory Result', fields: {}, blueprint: {
            inputs: { name: 'string', stock: 'number', error: 'string' }, events: {}
          } }
        ]
      },
      bundle: bundle.toString('base64')
    },
    integration: {
      manifest: {
        ...identity, format: 2, package: 'inventory-demo', name: 'Demo Inventory', description: 'Read fixture inventory by SKU.',
        endpoint, actions: { lookup: { input: { sku: 'string' }, output: { name: 'string', stock: 'number' } } }
      }
    }
  }
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  const submissions = await inventorySubmissions(process.argv[2], process.argv[3])
  const directory = 'dist/marketplace-blueprint-demo'
  await mkdir(directory, { recursive: true })
  for (const [name, submission] of Object.entries(submissions)) {
    await writeFile(`${directory}/${name}.json`, JSON.stringify(submission, null, 2))
  }
}
