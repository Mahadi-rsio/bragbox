import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { postgresDatabase } from '../../../packages/database/src/postgres'
import { backendRelease, type BackendRelease } from '../../../packages/sdk/src/marketplace'
import type { InstallRow, MarketplaceStorage } from './marketplace-storage'

type Location = 'sqlite' | 'postgres'
type SubmissionRow = { id: string; values_json: string; received_at: string }
type PluginModule = { onSubmit(values: Readonly<Record<string, string>>): Record<string, string> | Promise<Record<string, string>> }
type PluginRecords = { bragbox_plugin_submission: {
  site: string; package: string; app: string; node: string; id: string; values_json: string; received_at: string
} }
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const namespace = (release: BackendRelease) => `${release.publisher}/${release.package}`
const table = 'bragbox_plugin_submission'

export function localMarketplace(sqliteFile: string, directory: string, connection: () => Promise<string | undefined>, disabled: boolean): MarketplaceStorage {
  const db = new DatabaseSync(sqliteFile)
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS local_marketplace_install (
      release TEXT PRIMARY KEY, manifest TEXT NOT NULL, active INTEGER NOT NULL,
      namespace TEXT, storage TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS local_marketplace_schema (
      namespace TEXT PRIMARY KEY, manifest TEXT NOT NULL, storage TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ${table} (
      site TEXT NOT NULL, package TEXT NOT NULL, app TEXT NOT NULL, node TEXT NOT NULL, id TEXT NOT NULL,
      values_json TEXT NOT NULL, received_at TEXT NOT NULL, PRIMARY KEY (site, package, app, node, id)
    );
    CREATE INDEX IF NOT EXISTS bragbox_plugin_inbox ON ${table} (site, package, received_at DESC);`)
  const root = resolve(directory)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const artifactDir = (path: string) => join(root, digest(path))
  const row = (path: string) => db.prepare('SELECT manifest, active, storage FROM local_marketplace_install WHERE release = ?').get(path) as InstallRow | undefined
  const site = () => {
    const owner = db.prepare("SELECT owner FROM site WHERE id = 'site'").get()?.owner
    if (typeof owner !== 'string') throw new Error('Studio setup required')
    return owner
  }
  async function postgres<T>(operation: (database: ReturnType<typeof postgresDatabase<PluginRecords>>) => Promise<T>) {
    const url = await connection()
    if (!url) throw new Error('Connect PostgreSQL before choosing it for plugin submissions.')
    const database = postgresDatabase<PluginRecords>(url)
    try { return await operation(database) } finally { await database.destroy() }
  }
  const pending = new Map<string, Promise<void>>()
  function transaction<T>(operation: () => T) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const value = operation()
      db.exec('COMMIT')
      return value
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function compatible(release: BackendRelease, storage: Location) {
    const previous = db.prepare('SELECT manifest, storage FROM local_marketplace_schema WHERE namespace = ?').get(namespace(release))
    if (!previous) return
    if (previous.storage !== storage) throw new Error('The plugin submission storage cannot be changed in place.')
    const old = backendRelease.parse(JSON.parse(String(previous.manifest)))
    if (old.form.id !== release.form.id) throw new Error('The public form ID cannot change during an upgrade.')
    for (const [key, field] of Object.entries(old.form.fields)) {
      const next = release.form.fields[key]
      if (!next || next.type !== field.type || next.maxLength < field.maxLength || (!field.required && next.required))
        throw new Error('The new release must preserve the existing form fields.')
    }
    if (Object.entries(release.form.fields).some(([key, field]) => !Object.hasOwn(old.form.fields, key) && field.required))
      throw new Error('New form fields must be optional.')
  }
  async function loadBackend(path: string, release: BackendRelease) {
    const file = join(artifactDir(path), release.backendSha256 + '.mjs')
    if (digest(readFileSync(file)) !== release.backendSha256) throw new Error('Installed backend checksum mismatch')
    const plugin = await import(pathToFileURL(file).href) as PluginModule
    if (typeof plugin.onSubmit !== 'function') throw new Error('Plugin must export onSubmit')
    return plugin
  }
  function activate(path: string, active: boolean, scope: string | null) {
    if (active && scope) db.prepare('UPDATE local_marketplace_install SET active = 0 WHERE namespace = ?').run(scope)
    db.prepare('UPDATE local_marketplace_install SET active = ? WHERE release = ?').run(Number(active), path)
  }

  return {
    async list(activeOnly) {
      return db.prepare('SELECT manifest, active, storage FROM local_marketplace_install' + (activeOnly ? ' WHERE active = 1' : '')).all() as InstallRow[]
    },
    async get(path) { return row(path) },
    async install(path, release, ui, backend, storage) {
      if (row(path)) return
      const scope = release.format === 3 ? namespace(release) : null
      const dest = artifactDir(path)
      mkdirSync(dest, { mode: 0o700, recursive: true })
      function stage(name: string, bytes: Buffer) {
        const target = join(dest, name)
        const temp = target + '.' + randomUUID()
        try {
          writeFileSync(temp, bytes, { mode: 0o600, flag: 'wx' })
          renameSync(temp, target)
        } finally { rmSync(temp, { force: true }) }
      }
      if (ui.length) stage('ui.html', ui)
      if (release.format === 3) {
        if (!backend || disabled) throw new Error('Backend plugins are disabled or missing a module')
        stage(release.backendSha256 + '.mjs', backend)
        await loadBackend(path, release)
      }
      transaction(() => {
        if (row(path)) return
        if (release.format === 3) compatible(release, storage)
        db.prepare('INSERT INTO local_marketplace_install (release, manifest, active, namespace, storage) VALUES (?,?,0,?,?)')
          .run(path, JSON.stringify(release), scope, storage)
        if (scope) db.prepare('INSERT INTO local_marketplace_schema VALUES (?,?,?) ON CONFLICT(namespace) DO UPDATE SET manifest=excluded.manifest')
          .run(scope, JSON.stringify(release), storage)
        activate(path, true, scope)
      })
    },
    async activate(path, active) {
      transaction(() => {
        const current = row(path)
        if (!current) return
        const manifest = JSON.parse(current.manifest)
        activate(path, active, manifest.format === 3 ? namespace(backendRelease.parse(manifest)) : null)
      })
    },
    async remove(path) {
      db.prepare('DELETE FROM local_marketplace_install WHERE release = ?').run(path)
      rmSync(artifactDir(path), { recursive: true, force: true })
    },
    async frame(path) {
      const current = row(path)
      if (!current?.active || JSON.parse(current.manifest).format === 2) return undefined
      return readFileSync(join(artifactDir(path), 'ui.html'))
    },
    backend: {
      enabled: !disabled,
      async prepare(release, storage) {
        compatible(release, storage)
        if (storage === 'postgres') await postgres(async database => {
          await database.schema.createTable(table).ifNotExists()
            .addColumn('site', 'varchar(64)', c => c.notNull()).addColumn('package', 'varchar(64)', c => c.notNull())
            .addColumn('app', 'varchar(36)', c => c.notNull()).addColumn('node', 'varchar(160)', c => c.notNull())
            .addColumn('id', 'varchar(36)', c => c.notNull()).addColumn('values_json', 'text', c => c.notNull())
            .addColumn('received_at', 'varchar(30)', c => c.notNull())
            .addPrimaryKeyConstraint('marketplace_submission_pk', ['site', 'package', 'app', 'node', 'id']).execute()
          await database.schema.createIndex('bragbox_plugin_inbox').ifNotExists().on(table).columns(['site', 'package', 'received_at']).execute()
        })
      },
      async submit(release, storage, submission) {
        if (disabled) throw new Error('Backend plugins disabled')
        const owner = site()
        const scope = namespace(release)
        const { app, node, id, values } = submission
        const job = JSON.stringify([owner, scope, app, node, id])
        const existing = pending.get(job)
        if (existing) return existing
        const write = async () => {
          const consumed = storage === 'sqlite'
            ? db.prepare(`SELECT 1 FROM ${table} WHERE site=? AND package=? AND app=? AND node=? AND id=?`).get(owner, scope, app, node, id)
            : await postgres(database => database.selectFrom(table).select('id').where('site', '=', owner).where('package', '=', scope)
              .where('app', '=', app).where('node', '=', node).where('id', '=', id).executeTakeFirst())
          if (consumed) return
          const path = `${scope}/${release.version}`
          if (!row(path)?.active) throw new Error('Release is no longer active')
          const plugin = await loadBackend(path, release)
          const result = await plugin.onSubmit(Object.freeze({ ...values }))
          if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('Invalid plugin result')
          for (const [key, value] of Object.entries(result)) {
            const field = release.form.fields[key]
            if (!Object.hasOwn(release.form.fields, key) || typeof value !== 'string' || value.length > field.maxLength || (field.type === 'email' && value !== '' && !z.email().safeParse(value).success))
              throw new Error('Invalid plugin field')
          }
          if (Object.entries(release.form.fields).some(([key, field]) => field.required && !result[key]?.trim()))
            throw new Error('Plugin omitted a required field')
          if (!row(path)?.active) throw new Error('Release is no longer active')
          const record = { site: owner, package: scope, app, node, id, values_json: JSON.stringify(result), received_at: new Date().toISOString() }
          if (storage === 'postgres') await postgres(database => database.insertInto(table).values(record)
            .onConflict(conflict => conflict.columns(['site', 'package', 'app', 'node', 'id']).doNothing()).execute())
          else db.prepare(`INSERT INTO ${table} VALUES (?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`).run(...Object.values(record))
        }
        const task = write()
        pending.set(job, task)
        try { await task } finally { pending.delete(job) }
      },
      async inbox(release, storage) {
        const owner = site()
        const scope = namespace(release)
        const rows = storage === 'sqlite'
          ? db.prepare(`SELECT id, values_json, received_at FROM ${table} WHERE site=? AND package=? ORDER BY received_at DESC LIMIT 50`).all(owner, scope) as SubmissionRow[]
          : await postgres(database => database.selectFrom(table).select(['id', 'values_json', 'received_at'])
            .where('site', '=', owner).where('package', '=', scope).orderBy('received_at', 'desc').limit(50).execute())
        return rows.map(item => ({ id: item.id, values: JSON.parse(item.values_json), receivedAt: item.received_at }))
      }
    }
  }
}
