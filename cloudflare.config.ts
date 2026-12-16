import { bindings, defineConfig } from 'cf/config'

export default defineConfig({
  worker: {
    name: process.env.BRAGBOX_WORKER_NAME ?? 'bragbox',
    entrypoint: './dist/worker.mjs',
    compatibilityDate: '2026-08-06',
    compatibilityFlags: ['nodejs_compat'],
    observability: { enabled: true, redactQueryString: true, traces: { enabled: true } },
    assets: { htmlHandling: 'none', runWorkerFirst: ['/'] },
    env: {
      DB: bindings.d1({ id: process.env.BRAGBOX_D1_ID, name: process.env.BRAGBOX_D1_NAME ?? 'bragbox' }),
      MEDIA: bindings.r2({ name: process.env.BRAGBOX_MEDIA_BUCKET ?? 'bragbox-media' }),
      ASSETS: bindings.assets(),
      ...(process.env.BRAGBOX_SITE_URL ? { SITE_URL: bindings.text(process.env.BRAGBOX_SITE_URL) } : {}),
      ...(process.env.PLUGIN_REGISTRY_URL ? { PLUGIN_REGISTRY_URL: bindings.text(process.env.PLUGIN_REGISTRY_URL) } : {}),
      ...(process.env.PLUGIN_SIGNING_PUBLIC_KEYS ? { PLUGIN_SIGNING_PUBLIC_KEYS: bindings.text(process.env.PLUGIN_SIGNING_PUBLIC_KEYS) } : {})
    }
  }
})
