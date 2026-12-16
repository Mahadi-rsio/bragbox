import type { D1Database } from '@cloudflare/workers-types'
import type { BackendRelease, MarketplaceRelease } from '../../../packages/sdk/src/marketplace'

export type InstallRow = { manifest: string; active: number; storage?: 'sqlite' | 'postgres' }
export type MarketplaceStorage = {
  list(activeOnly: boolean): Promise<InstallRow[]>
  get(path: string): Promise<InstallRow | undefined>
  install(path: string, release: MarketplaceRelease, ui: Buffer, backend: Buffer | undefined, storage: 'sqlite' | 'postgres'): Promise<void>
  activate(path: string, active: boolean): Promise<void>
  remove(path: string): Promise<void>
  frame(path: string): Promise<Buffer | undefined>
  backend?: {
    /** Whether this server currently accepts and runs administrator-approved backend plugins. */
    enabled: boolean
    prepare(release: BackendRelease, storage: 'sqlite' | 'postgres'): Promise<void>
    submit(release: BackendRelease, storage: 'sqlite' | 'postgres', submission: {
      app: string; node: string; id: string; values: Record<string, string>
    }): Promise<void>
    inbox(release: BackendRelease, storage: 'sqlite' | 'postgres'): Promise<{ id: string; values: Record<string, string>; receivedAt: string }[]>
  }
}

export function d1MarketplaceStorage(db: D1Database): MarketplaceStorage {
  return {
    async list(activeOnly) {
      const where = activeOnly ? ' WHERE active = 1' : ''
      return (await db.prepare('SELECT manifest, active FROM marketplace_install' + where).all<InstallRow>()).results
    },
    async get(path) {
      return await db.prepare('SELECT manifest, active FROM marketplace_install WHERE release = ?').bind(path).first<InstallRow>() ?? undefined
    },
    async install(path, release, bundle) {
      const statements = [db.prepare('INSERT INTO marketplace_install (release, manifest, active) VALUES (?, ?, 1)').bind(path, JSON.stringify(release))]
      for (let offset = 0; offset < bundle.length; offset += 48_000) {
        statements.push(db.prepare('INSERT INTO marketplace_chunk (release, position, content) VALUES (?, ?, ?)')
          .bind(path, offset, bundle.subarray(offset, offset + 48_000).toString('base64')))
      }
      await db.batch(statements)
    },
    async activate(path, active) {
      await db.prepare('UPDATE marketplace_install SET active = ? WHERE release = ?').bind(Number(active), path).run()
    },
    async remove(path) {
      await db.batch([
        db.prepare('DELETE FROM marketplace_chunk WHERE release = ?').bind(path),
        db.prepare('DELETE FROM marketplace_install WHERE release = ?').bind(path)
      ])
    },
    async frame(path) {
      const { results } = await db.prepare(`SELECT content FROM marketplace_chunk JOIN marketplace_install USING (release)
        WHERE release = ? AND active = 1 ORDER BY position`).bind(path).all<{ content: string }>()
      return results.length ? Buffer.concat(results.map(row => Buffer.from(row.content, 'base64'))) : undefined
    }
  }
}
