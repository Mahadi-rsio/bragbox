import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'

const publisher = process.argv[2]
if (!publisher || !/^[a-z][a-z0-9-]{0,23}$/.test(publisher)) throw new Error('Pass your Marketplace publisher namespace.')
const { outputFiles } = await build({
  entryPoints: [new URL('./hero.tsx', import.meta.url).pathname],
  bundle: true, write: false, minify: true, jsx: 'automatic', format: 'iife',
  define: { 'process.env.NODE_ENV': '"production"' }
})
const script = outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
const bundle = Buffer.from(`<!doctype html><meta charset="utf-8"><style>body{margin:0}#block{display:flow-root}</style><main id="block"></main><script>${script}</script>`)
const manifest = {
  format: 1, publisher, package: 'example-hero', version: '1.0.0', name: 'Example Hero',
  description: 'A self-contained React hero to test Marketplace publishing.',
  sha256: createHash('sha256').update(bundle).digest('hex'),
  blocks: [{ id: 'hero', label: 'Example Hero', fields: {
    title: { type: 'text', label: 'Heading', default: 'Welcome to our workspace' },
    description: { type: 'textarea', label: 'Description', default: 'Find the information your team needs.' }
  } }]
}
await mkdir('dist/marketplace-example', { recursive: true })
await writeFile('dist/marketplace-example/submission.json', JSON.stringify({ manifest, bundle: bundle.toString('base64') }))
