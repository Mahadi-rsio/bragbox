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
      ...(process.env.MARKETPLACE_WORKER ? { MARKETPLACE: bindings.worker({ worker: process.env.MARKETPLACE_WORKER }) } : {}),
      ...(process.env.MARKETPLACE_URL ? { MARKETPLACE_URL: bindings.text(process.env.MARKETPLACE_URL) } : {}),
      ...(process.env.MARKETPLACE_PUBLIC_KEY ? { MARKETPLACE_PUBLIC_KEY: bindings.text(process.env.MARKETPLACE_PUBLIC_KEY) } : {}),
      ...(process.env.BRAGBOX_SITE_URL ? { SITE_URL: bindings.text(process.env.BRAGBOX_SITE_URL) } : {}),
    }
  }
})
