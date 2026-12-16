import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const publisher = process.argv[2]
if (!publisher || !/^[a-z][a-z0-9-]{0,23}$/.test(publisher)) throw new Error('Pass your Marketplace publisher namespace.')
const source = fileURLToPath(new URL('./form.tsx', import.meta.url))
const result = await build({
  entryPoints: [source], bundle: true, format: 'iife', minify: true, write: false,
  outfile: 'contact.js', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }
})
const script = result.outputFiles.find(file => file.path.endsWith('.js')).text.replace(/<\/script/gi, '<\\/script')
const css = result.outputFiles.find(file => file.path.endsWith('.css')).text
const bundle = Buffer.from(`<!doctype html><meta charset="utf-8"><style>${css}</style><main id="block"></main><script>${script}</script>`)
const backend = await readFile(new URL('./handler.mjs', import.meta.url))
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const manifest = {
  format: 3, sdkVersion: 1, publisher, package: 'contact-form', version: '1.0.0',
  name: 'Contact Form', description: 'Collect messages in the Studio inbox.',
  sha256: digest(bundle), backendSha256: digest(backend),
  blocks: [{ id: 'contact', label: 'Contact Form', fields: {
    title: { type: 'text', label: 'Heading', default: 'Contact us' },
    description: { type: 'textarea', label: 'Description', default: 'Send us a message.' }
  } }],
  form: { id: 'contact', fields: {
    name: { label: 'Name', type: 'text', required: true, maxLength: 120 },
    email: { label: 'Email', type: 'email', required: true, maxLength: 254 },
    message: { label: 'Message', type: 'textarea', required: true, maxLength: 4000 }
  } }
}
await mkdir('dist/marketplace-contact-form', { recursive: true })
await writeFile('dist/marketplace-contact-form/submission.json', JSON.stringify({
  manifest, bundle: bundle.toString('base64'), backend: backend.toString('base64')
}))
