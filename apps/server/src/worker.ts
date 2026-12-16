import type { MarketplaceService } from './marketplace'
import type { D1Database, R2Bucket } from '@cloudflare/workers-types'
import { Kysely } from 'kysely'
import { D1Dialect } from 'kysely-d1'
import type { Database } from '../../../packages/database/src/index'
import { createApp } from './app'
import { workerMedia } from './worker-media'


interface Bindings {
  DB: D1Database
  MEDIA: R2Bucket
  ASSETS: { fetch(request: Request): Promise<Response> }
  BETTER_AUTH_SECRET: string
  BOOTSTRAP_SECRET?: string
  SITE_URL?: string
  MARKETPLACE?: MarketplaceService
  MARKETPLACE_URL?: string
  MARKETPLACE_PUBLIC_KEY?: string
}

export default {
  async fetch(request: Request, env: Bindings) {
    const url = new URL(request.url)
    if (/^\/(?:admin(?:\/|$)|apps\/[^/]+(?:\/|$))/.test(url.pathname) && ['GET', 'HEAD'].includes(request.method)) {
      return env.ASSETS.fetch(new Request(new URL('/index.html', url), { method: request.method }))
    }
    if (!env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32) {
      return new Response('Configure BETTER_AUTH_SECRET before starting Studio.', { status: 503 })
    }
    // An explicit production URL keeps authentication on a single origin.
    const baseURL = new URL(env.SITE_URL ?? url.origin)
    if (url.origin !== baseURL.origin) return new Response('Incorrect site origin.', { status: 421 })
    const db = new Kysely<Database>({ dialect: new D1Dialect({ database: env.DB }) })
    const { app } = createApp({
      db, d1: env.DB, type: 'sqlite', secret: env.BETTER_AUTH_SECRET,
      bootstrap: env.BOOTSTRAP_SECRET?.length && env.BOOTSTRAP_SECRET.length >= 24 ? env.BOOTSTRAP_SECRET : undefined,
      baseURL, marketplaceService: env.MARKETPLACE, marketplaceOrigin: env.MARKETPLACE_URL, marketplaceKey: env.MARKETPLACE_PUBLIC_KEY, media: workerMedia(env.MEDIA)
    })
    return app.fetch(request)
  }
}
