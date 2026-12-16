import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { blockRelease } from '../../../packages/sdk/src/marketplace.ts'
import { simpleAuthBlock, simpleAuthFields } from '../../../packages/sdk/src/simple-auth.ts'

const bundle = await readFile(new URL('preview.html', import.meta.url))
const manifest = blockRelease.parse({
  format: 1, publisher: process.argv[2], package: 'simple-auth', version: '1.0.0',
  name: 'Bragbox Simple Auth',
  description: 'Customize the sign-in page for invited members of a published Bragbox app. Uses Studio’s built-in authentication and requires a compatible Studio release.',
  sha256: createHash('sha256').update(bundle).digest('hex'),
  blocks: [{ id: simpleAuthBlock, label: 'Simple Auth Sign-in', fields: simpleAuthFields }]
})
await mkdir('dist/marketplace-simple-auth', { recursive: true })
await writeFile('dist/marketplace-simple-auth/submission.json', JSON.stringify({ manifest, bundle: bundle.toString('base64') }))
