import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'

const publisher = process.argv[2]
if (!publisher || !/^[a-z][a-z0-9-]{0,23}$/.test(publisher)) throw new Error('Pass your Marketplace publisher namespace.')
const source = name => new URL(name, import.meta.url).pathname
const definition = await build({
  entryPoints: [source('blocks.tsx')], bundle: true, platform: 'node', format: 'esm',
  write: false, loader: { '.css': 'empty' }, jsx: 'automatic'
})
const { designBlocks } = await import('data:text/javascript;base64,' + Buffer.from(definition.outputFiles[0].text).toString('base64'))
const browser = await build({
  entryPoints: [source('client.tsx')], bundle: true, format: 'iife', minify: true, write: false,
  outfile: 'design-pack.js', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }
})
const script = browser.outputFiles.find(file => file.path.endsWith('.js')).text.replace(/<\/script/gi, '<\\/script')
const css = browser.outputFiles.find(file => file.path.endsWith('.css')).text
const bundle = Buffer.from(`<!doctype html><meta charset="utf-8"><style>body{margin:0}#block{display:flow-root}${css}</style><main id="block"></main><script>${script}</script>`)
const manifest = {
  format: 1, publisher, package: 'design-blocks', version: '1.0.0',
  name: 'Bragbox Design Blocks', description: 'Five ready-to-use layouts for Bragbox apps.',
  sha256: createHash('sha256').update(bundle).digest('hex'),
  blocks: Object.entries(designBlocks).map(([key, block]) => ({
    id: key.toLowerCase(), label: block.label, fields: Object.fromEntries(Object.entries(block.fields)
      .map(([field, config]) => [field, { ...config, default: block.defaultProps[field] }]))
  }))
}
await mkdir('dist/marketplace-design-pack', { recursive: true })
await writeFile('dist/marketplace-design-pack/submission.json', JSON.stringify({ manifest, bundle: bundle.toString('base64') }))
