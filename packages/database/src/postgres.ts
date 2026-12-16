import { readFileSync } from 'node:fs'
import pg from 'pg'
import { Kysely, PostgresDialect } from 'kysely'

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
