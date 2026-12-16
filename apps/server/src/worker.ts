import { createHash } from 'node:crypto'
import waitlist from '../../../plugins/r2/packages/r2-launch-waitlist/1.0.1/server.mjs'
import type { D1Database, R2Bucket } from '@cloudflare/workers-types'
import { Kysely } from 'kysely'
import { D1Dialect } from 'kysely-d1'
import type { Database } from '../../../packages/database/src/index'
import { createApp } from './app'
import { workerMedia } from './worker-media'

declare const BRAGBOX_WAITLIST_DIGEST: string

interface Bindings {
  DB: D1Database
  MEDIA: R2Bucket
  ASSETS: { fetch(request: Request): Promise<Response> }
  BETTER_AUTH_SECRET: string
  BOOTSTRAP_SECRET?: string
  SITE_URL?: string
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
      baseURL, media: workerMedia(env.MEDIA),
      loadPlugin: async (id, bytes) => {
        if (id !== 'r2-launch-waitlist' || createHash('sha256').update(bytes).digest('hex') !== BRAGBOX_WAITLIST_DIGEST)
          throw new Error('This server plugin is absent from the Worker build.')
        return waitlist
      }
    })
    return app.fetch(request)
  }
}
