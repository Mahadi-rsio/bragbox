import type { D1Database } from '@cloudflare/workers-types'
import type { CompiledQuery } from 'kysely'

export function statement(database: D1Database, query: { compile(): CompiledQuery }) {
  const { sql, parameters } = query.compile()
  return database.prepare(sql).bind(...parameters)
}
