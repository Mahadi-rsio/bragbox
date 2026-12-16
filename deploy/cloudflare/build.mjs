import { copyFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { build } from 'esbuild'
import { loadAndParseConfig } from '@cloudflare/config'
import { cleanBuildOutputDir, getWorkerBundleDir, writeAssets, writeRootConfig, writeWorkerConfig } from '@cloudflare/build-output-utils'

const root = process.cwd()
const buildContext = { isPreview: false, mode: undefined }
const { config } = await loadAndParseConfig('cloudflare.config.ts', buildContext)
const worker = config.worker
await build({
  entryPoints: ['apps/server/src/worker.ts'], outfile: 'dist/worker.mjs',
  bundle: true, platform: 'node', format: 'esm', jsx: 'automatic', minify: true,
  conditions: ['workerd', 'worker'], external: ['cloudflare:*'],
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire("/worker.mjs");' },
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  }
})

await cleanBuildOutputDir(root)
const bundle = getWorkerBundleDir(root)
await mkdir(bundle, { recursive: true })
await copyFile('dist/worker.mjs', join(bundle, 'worker.mjs'))
await writeAssets({ root, sourceDirectory: join(root, 'dist/admin') })
await writeRootConfig({ root, buildContext })
await writeWorkerConfig({
  root, config: worker,
  manifest: { type: 'complete', mainModule: 'worker.mjs', modules: { 'worker.mjs': { type: 'esm' } } }
})
