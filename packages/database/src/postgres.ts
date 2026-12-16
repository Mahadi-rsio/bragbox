import { readFileSync } from 'node:fs'
import pg from 'pg'
import { Kysely, PostgresDialect } from 'kysely'

export class PostgresChannelBindingUnavailable extends Error {
  constructor() {
    super('This Worker cannot connect with channel_binding=require. If your provider allows it, remove channel_binding and use sslmode=verify-full for verified TLS.')
  }
}

export function postgresDatabase<Schema>(url: string) {
  const parsed = new URL(url)
  const channelBinding = parsed.searchParams.get('channel_binding')
  const worker = globalThis.navigator?.userAgent === 'Cloudflare-Workers'
  if (worker && channelBinding === 'require') throw new PostgresChannelBindingUnavailable()
  if (channelBinding) parsed.searchParams.delete('channel_binding')
  if (channelBinding === 'require') {
    if (parsed.searchParams.get('sslmode') === 'disable') throw new Error('Channel binding requires TLS.')
    // pg uses SCRAM-PLUS when offered. Always verify TLS for these URLs.
    parsed.searchParams.set('sslmode', 'verify-full')
  }
  const caFile = process.env.PGSSLROOTCERT
  const pool = new pg.Pool({
    connectionString: channelBinding ? parsed.href : url, max: 8, connectionTimeoutMillis: 5000,
    enableChannelBinding: !worker && (channelBinding === 'prefer' || channelBinding === 'require'),
    ssl: caFile ? { ca: readFileSync(caFile, 'utf8'), rejectUnauthorized: true } : undefined
  })
  return new Kysely<Schema>({ dialect: new PostgresDialect({ pool }) })
}
