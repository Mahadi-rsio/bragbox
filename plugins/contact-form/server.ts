import { randomUUID } from 'node:crypto'
import { Migrator, type Migration } from 'kysely/migration'
import { postgresDatabase } from '../../packages/database/src/postgres'

interface ContactDatabase {
  nova_contact_submission: { id: string; siteId: string; name: string; email: string; message: string; receivedAt: Date }
}

const createSubmissions: Migration = {
  async up(db) {
    await db.schema.createTable('nova_contact_submission')
      .addColumn('id', 'uuid', column => column.primaryKey())
      .addColumn('siteId', 'varchar(64)', column => column.notNull())
      .addColumn('name', 'varchar(120)', column => column.notNull())
      .addColumn('email', 'varchar(254)', column => column.notNull())
      .addColumn('message', 'text', column => column.notNull())
      .addColumn('receivedAt', 'timestamptz', column => column.notNull()).execute()
    await db.schema.createIndex('nova_contact_inbox_order').on('nova_contact_submission')
      .columns(['siteId', 'receivedAt']).execute()
  }
}

export function contactStorage(url: string) {
  const db = postgresDatabase<ContactDatabase>(url)
  return {
    async migrate() {
      const result = await new Migrator({
        db,
        migrationTableName: 'nova_contact_migration',
        migrationLockTableName: 'nova_contact_migration_lock',
        provider: { async getMigrations() { return { '001_submissions': createSubmissions } } }
      }).migrateToLatest()
      if (result.error) throw result.error
    },
    inbox(siteId: string) {
      return db.selectFrom('nova_contact_submission').selectAll().where('siteId', '=', siteId)
        .orderBy('receivedAt', 'desc').limit(50).execute()
    },
    async save(siteId: string, submission: { name: string; email: string; message: string }) {
      await db.insertInto('nova_contact_submission').values({
        ...submission, siteId, id: randomUUID(), receivedAt: new Date()
      }).execute()
    },
    close: () => db.destroy()
  }
}
