import { bindings, defineConfig } from 'cf/config'

const studioUrl = process.env.BRAGBOX_SITE_URL
const productionMarketplace = 'https://bragbox-marketplace.rsioex.workers.dev'
const isProductionStudio = studioUrl?.replace(/\/$/, '') === 'https://bragbox.rsioex.workers.dev'
const marketplaceUrl = process.env.MARKETPLACE_URL || (isProductionStudio ? productionMarketplace : undefined)
const usesProductionMarketplace = isProductionStudio && marketplaceUrl?.replace(/\/$/, '') === productionMarketplace
const marketplaceWorker = process.env.MARKETPLACE_WORKER || (usesProductionMarketplace ? 'bragbox-marketplace' : undefined)
const marketplaceKey = process.env.MARKETPLACE_PUBLIC_KEY || (usesProductionMarketplace
  ? 'MCowBQYDK2VwAyEAQoiU79f3z6sEfECpjdyt/FyYXb/xLQENcN7OXadQn34='
  : undefined)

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
      ...(marketplaceWorker ? { MARKETPLACE: bindings.worker({ worker: marketplaceWorker }) } : {}),
      ...(marketplaceUrl ? { MARKETPLACE_URL: bindings.text(marketplaceUrl) } : {}),
      ...(marketplaceKey ? { MARKETPLACE_PUBLIC_KEY: bindings.text(marketplaceKey) } : {}),
      ...(studioUrl ? { SITE_URL: bindings.text(studioUrl) } : {})
    }
  }
})
