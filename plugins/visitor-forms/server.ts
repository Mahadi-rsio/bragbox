import { randomUUID } from 'node:crypto'
import { Migrator, type Migration } from 'kysely/migration'
import { z } from 'zod'
import { postgresDatabase } from '../../packages/database/src/postgres'

interface VisitorDatabase {
  nova_newsletter_subscriber: { id: string; siteId: string; email: string; receivedAt: Date }
  nova_feedback_response: { id: string; siteId: string; rating: number; message: string; receivedAt: Date }
}

const newsletter: Migration = {
  async up(db) {
    await db.schema.createTable('nova_newsletter_subscriber')
      .addColumn('id', 'uuid', c => c.primaryKey())
      .addColumn('siteId', 'varchar(64)', c => c.notNull())
      .addColumn('email', 'varchar(254)', c => c.notNull())
      .addColumn('receivedAt', 'timestamptz', c => c.notNull())
      .addUniqueConstraint('nova_newsletter_site_email', ['siteId', 'email']).execute()
    await db.schema.createIndex('nova_newsletter_site_date').on('nova_newsletter_subscriber')
      .columns(['siteId', 'receivedAt']).execute()
  }
}

const feedback: Migration = {
  async up(db) {
    await db.schema.createTable('nova_feedback_response')
      .addColumn('id', 'uuid', c => c.primaryKey())
      .addColumn('siteId', 'varchar(64)', c => c.notNull())
      .addColumn('rating', 'integer', c => c.notNull())
      .addColumn('message', 'text', c => c.notNull())
      .addColumn('receivedAt', 'timestamptz', c => c.notNull()).execute()
    await db.schema.createIndex('nova_feedback_site_date').on('nova_feedback_response')
      .columns(['siteId', 'receivedAt']).execute()
  }
}

const honeypot = z.string().max(2000).optional()
const signup = z.object({ email: z.email().max(254), consent: z.literal('on'), website: honeypot })
const response = z.object({
  rating: z.enum(['1', '2', '3', '4', '5']).transform(Number),
  message: z.string().trim().max(4000),
  website: honeypot
})
export const visitorPluginIds = ['newsletter-signup', 'feedback-collection'] as const
export type VisitorPlugin = (typeof visitorPluginIds)[number]

export function visitorStorage(url: string, plugin: VisitorPlugin) {
  const db = postgresDatabase<VisitorDatabase>(url)
  const isNewsletter = plugin === 'newsletter-signup'
  const prefix = isNewsletter ? 'nova_newsletter' : 'nova_feedback'
  return {
    async migrate() {
      const result = await new Migrator({
        db,
        migrationTableName: prefix + '_migration',
        migrationLockTableName: prefix + '_migration_lock',
        provider: { async getMigrations() { return { '001_initial': isNewsletter ? newsletter : feedback } } }
      }).migrateToLatest()
      if (result.error) throw result.error
    },
    async inbox(siteId: string) {
      return isNewsletter
        ? db.selectFrom('nova_newsletter_subscriber').select(['id', 'email', 'receivedAt']).where('siteId', '=', siteId).orderBy('receivedAt', 'desc').limit(50).execute()
        : db.selectFrom('nova_feedback_response').select(['id', 'rating', 'message', 'receivedAt']).where('siteId', '=', siteId).orderBy('receivedAt', 'desc').limit(50).execute()
    },
    async submit(siteId: string, body: unknown) {
      const base = { siteId, id: randomUUID(), receivedAt: new Date() }
      if (isNewsletter) {
        const input = signup.safeParse(body)
        if (!input.success) return false
        if (!input.data.website) {
          await db.insertInto('nova_newsletter_subscriber').values({ ...base, email: input.data.email.toLowerCase() })
            .onConflict(oc => oc.columns(['siteId', 'email']).doNothing()).execute()
        }
      } else {
        const input = response.safeParse(body)
        if (!input.success) return false
        if (!input.data.website) {
          await db.insertInto('nova_feedback_response').values({ ...base, rating: input.data.rating, message: input.data.message }).execute()
        }
      }
      return true
    },
    close: () => db.destroy()
  }
}
