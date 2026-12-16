import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import pg from 'pg'
import mysql from 'mysql2'
import { Kysely, MysqlDialect, PostgresDialect, SqliteDialect } from 'kysely'
import { Migrator, type Migration } from 'kysely/migration'

export interface Site {
  id: string
  name: string
  description: string
  theme: string
  owner: string
}
export interface Content {
  id: string
  kind: 'page' | 'post'
  title: string
  slug: string
  blocks: string
  version: number
  updated: string
  liveSlug: string | null
  liveTitle: string | null
  liveBlocks: string | null
}
export interface Database {
  application: { id: string; slug: string; title: string; draft: string; live: string | null; version: number }
  app_revision: { appId: string; version: number; document: string }
  app_member: { appId: string; userId: string; role: 'manager' | 'member' }
  app_invite: { tokenHash: string; appId: string; email: string; role: 'manager' | 'member'; expiresAt: string }
  site: Site
  content: Content
  revision: { contentId: string; version: number; title: string; slug: string; blocks: string; updated: string }
  installation: { id: string }
  plugin: { id: string; active: number; package: string | null; executable: string | null }
  plugin_connection: { id: string; credentials: string }
  // Better Auth owns the migrations for these tables. Bootstrap writes them
  // alongside the site record in a single database transaction.
  user: { id: string; name: string; email: string; emailVerified: boolean | number; createdAt: Date | string; updatedAt: Date | string }
  account: { id: string; accountId: string; providerId: 'credential'; userId: string; password: string; createdAt: Date | string; updatedAt: Date | string }
}

const initial: Migration = {
  async up(db) {
    await db.schema.createTable('installation').addColumn('id', 'varchar(36)', c => c.primaryKey()).execute()
    await db.schema.createTable('site').addColumn('id', 'varchar(36)', c => c.primaryKey())
      .addColumn('name', 'varchar(120)', c => c.notNull()).addColumn('description', 'text', c => c.notNull())
      .addColumn('theme', 'varchar(30)', c => c.notNull()).addColumn('owner', 'varchar(64)', c => c.notNull()).execute()
    await db.schema.createTable('content').addColumn('id', 'varchar(36)', c => c.primaryKey())
      .addColumn('kind', 'varchar(10)', c => c.notNull()).addColumn('title', 'varchar(180)', c => c.notNull())
      .addColumn('slug', 'varchar(180)', c => c.notNull()).addColumn('blocks', 'text', c => c.notNull())
      .addColumn('version', 'integer', c => c.notNull()).addColumn('updated', 'varchar(30)', c => c.notNull())
      .addColumn('liveSlug', 'varchar(180)').addColumn('liveTitle', 'varchar(180)').addColumn('liveBlocks', 'text')
      .addUniqueConstraint('draft_route', ['kind', 'slug']).addUniqueConstraint('live_route', ['kind', 'liveSlug']).execute()
    await db.schema.createTable('revision').addColumn('contentId', 'varchar(36)', c => c.references('content.id').onDelete('cascade'))
      .addColumn('version', 'integer', c => c.notNull()).addColumn('title', 'varchar(180)', c => c.notNull())
      .addColumn('slug', 'varchar(180)', c => c.notNull()).addColumn('blocks', 'text', c => c.notNull())
      .addColumn('updated', 'varchar(30)', c => c.notNull()).addPrimaryKeyConstraint('revision_pk', ['contentId', 'version']).execute()
  }
}

const plugins: Migration = {
  async up(db) {
    await db.schema.createTable('plugin').addColumn('id', 'varchar(100)', c => c.primaryKey())
      .addColumn('active', 'integer', c => c.notNull()).execute()
  }
}

const pluginConnection: Migration = {
  async up(db) {
    await db.schema.createTable('plugin_connection').addColumn('id', 'varchar(100)', c => c.primaryKey())
      .addColumn('credentials', 'text', c => c.notNull()).execute()
  }
}

export function postgresDatabase<Schema>(url: string) {
  const parsed = new URL(url)
  const channelBinding = parsed.searchParams.get('channel_binding')
  if (channelBinding) parsed.searchParams.delete('channel_binding')
  if (channelBinding === 'require') {
    if (parsed.searchParams.get('sslmode') === 'disable') throw new Error('Channel binding requires TLS.')
    // pg uses SCRAM-PLUS when offered. Always verify TLS for these URLs.
    parsed.searchParams.set('sslmode', 'verify-full')
  }
  const caFile = process.env.PGSSLROOTCERT
  const pool = new pg.Pool({
    connectionString: channelBinding ? parsed.href : url, max: 8, connectionTimeoutMillis: 5000,
    enableChannelBinding: channelBinding === 'prefer' || channelBinding === 'require',
    ssl: caFile ? { ca: readFileSync(caFile, 'utf8'), rejectUnauthorized: true } : undefined
  })
  return new Kysely<Schema>({ dialect: new PostgresDialect({ pool }) })
}

export function connectPostgres(url: string | undefined) {
  if (!url || !/^postgres(?:ql)?:\/\//.test(url)) throw new Error('Set DATABASE_URL to a PostgreSQL connection URL.')
  return { db: postgresDatabase<Database>(url), type: 'postgres' as const }
}

export function connect(url: string | undefined, file: string) {
  if (url && /^postgres(?:ql)?:\/\//.test(url)) return connectPostgres(url)
  if (url?.startsWith('mysql://')) {
    const caFile = process.env.MYSQL_TLS_CA_FILE
    const pool = mysql.createPool({
      uri: url, connectionLimit: 8, connectTimeout: 5000,
      ssl: caFile ? { ca: readFileSync(caFile, 'utf8'), verifyIdentity: true } : undefined
    })
    return { db: new Kysely<Database>({ dialect: new MysqlDialect({ pool }) }), type: 'mysql' as const }
  }
  if (url) throw new Error('DATABASE_URL must use postgres:// or mysql://')
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const database = new DatabaseSync(file)
  database.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000')
  const sqlite = {
    close: () => database.close(),
    prepare(query: string) {
      const statement = database.prepare(query)
      return {
        reader: statement.columns().length > 0,
        all: (parameters: readonly unknown[]) => statement.all(...parameters as SQLInputValue[]),
        run: (parameters: readonly unknown[]) => statement.run(...parameters as SQLInputValue[]),
        iterate: (parameters: readonly unknown[]) => statement.iterate(...parameters as SQLInputValue[])
      }
    }
  }
  return { db: new Kysely<Database>({ dialect: new SqliteDialect({ database: sqlite }) }), type: 'sqlite' as const }
}

const remotePackages: Migration = {
  async up(db) {
    await db.schema.alterTable('plugin').addColumn('package', 'text').execute()
  }
}

const executablePlugins: Migration = {
  async up(db) {
    await db.schema.alterTable('plugin').addColumn('executable', 'text').execute()
  }
}

const applications: Migration = {
  async up(db) {
    await db.schema.createTable('application').addColumn('id', 'varchar(36)', c => c.primaryKey())
      .addColumn('slug', 'varchar(120)', c => c.notNull().unique()).addColumn('title', 'varchar(120)', c => c.notNull())
      .addColumn('draft', 'text', c => c.notNull()).addColumn('live', 'text').addColumn('version', 'integer', c => c.notNull()).execute()
    await db.schema.createTable('app_revision').addColumn('appId', 'varchar(36)', c => c.references('application.id').onDelete('cascade').notNull())
      .addColumn('version', 'integer', c => c.notNull()).addColumn('document', 'text', c => c.notNull())
      .addPrimaryKeyConstraint('app_revision_pk', ['appId', 'version']).execute()
    await db.schema.createTable('app_member').addColumn('appId', 'varchar(36)', c => c.references('application.id').onDelete('cascade').notNull())
      .addColumn('userId', 'varchar(64)', c => c.notNull()).addColumn('role', 'varchar(10)', c => c.notNull())
      .addPrimaryKeyConstraint('app_member_pk', ['appId', 'userId']).execute()
    await db.schema.createTable('app_invite').addColumn('tokenHash', 'varchar(64)', c => c.primaryKey())
      .addColumn('appId', 'varchar(36)', c => c.references('application.id').onDelete('cascade').notNull())
      .addColumn('email', 'varchar(254)', c => c.notNull()).addColumn('role', 'varchar(10)', c => c.notNull())
      .addColumn('expiresAt', 'varchar(30)', c => c.notNull()).execute()
  }
}

export async function migrate(db: Kysely<Database>) {
  const result = await new Migrator({ db, provider: { async getMigrations() { return { '001_initial': initial, '002_plugins': plugins, '003_plugin_connection': pluginConnection, '004_remote_packages': remotePackages, '005_executable_plugins': executablePlugins, '006_applications': applications } } } }).migrateToLatest()
  if (result.error) throw result.error
}
