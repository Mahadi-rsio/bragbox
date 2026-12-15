import { sql } from 'kysely'
import { connectPostgres } from './index'

try {
  const { db } = connectPostgres(process.env.DATABASE_URL)
  try {
    await sql`select 1`.execute(db)
    console.log('PostgreSQL connection verified.')
  } finally {
    await db.destroy()
  }
} catch (error) {
  const code = (error as { code?: string }).code
  console.error(code && /^[A-Z0-9_]+$/.test(code)
    ? `PostgreSQL connection failed (${code}).`
    : 'PostgreSQL connection failed. Check DATABASE_URL, TLS configuration, and network access.')
  process.exitCode = 1
}
