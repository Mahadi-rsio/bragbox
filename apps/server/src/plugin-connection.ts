import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import { sql } from 'kysely'
import { z } from 'zod'
import { postgresDatabase } from '../../../packages/database/src/postgres'

export const connectionInput = z.object({
  url: z.string().trim().max(2048).refine(value => {
    try {
      const url = new URL(value)
      return ['postgres:', 'postgresql:'].includes(url.protocol)
        && !!url.hostname && !!url.username && url.pathname.length > 1 && !url.hash
        && [...url.searchParams].every(([key, value]) =>
          (key === 'sslmode' && ['disable', 'require', 'verify-ca', 'verify-full'].includes(value))
          || (key === 'channel_binding' && ['disable', 'prefer', 'require'].includes(value)))
        && url.searchParams.getAll('sslmode').length <= 1
        && url.searchParams.getAll('channel_binding').length <= 1
        && !(url.searchParams.get('channel_binding') === 'require' && url.searchParams.get('sslmode') === 'disable')
    } catch {
      return false
    }
  }, 'Enter a PostgreSQL URL with a username, host, and database name. Supported options are sslmode and channel_binding.')
})

export function connectionEncryption(secret: string) {
  function deriveKey() {
    return new Promise<Buffer>((resolve, reject) => {
      scrypt(secret, 'novacms-plugin-postgres-v1', 32, (error, key) => error ? reject(error) : resolve(key))
    })
  }
  return {
    async seal(url: string) {
      const key = await deriveKey()
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      const encrypted = Buffer.concat([cipher.update(url, 'utf8'), cipher.final()])
      return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url')
    },
    async open(value: string) {
      const key = await deriveKey()
      const data = Buffer.from(value, 'base64url')
      const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12))
      decipher.setAuthTag(data.subarray(12, 28))
      return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8')
    }
  }
}

export async function testConnection(url: string) {
  const db = postgresDatabase(url)
  try { await sql`select 1`.execute(db) }
  finally { await db.destroy() }
}
