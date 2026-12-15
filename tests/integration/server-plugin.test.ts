import { generateKeyPairSync, sign } from 'node:crypto'
import { afterEach, expect, test, vi } from 'vitest'

afterEach(() => vi.unstubAllEnvs())

test('loads a signed server plugin and rejects altered or untrusted payloads', async () => {
  const keys = generateKeyPairSync('ed25519')
  const otherPublisher = generateKeyPairSync('ed25519')
  vi.stubEnv('PLUGIN_SIGNING_PUBLIC_KEYS', keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'))
  const { loadServerPlugin } = await import('../../apps/server/src/server-plugin')
  const payload = Buffer.from(JSON.stringify({
    format: 3, id: 'r2-test-signup', version: '1.0.0', name: 'Test Signup', description: 'A test signup block.',
    block: {
      layout: 'signup',
      title: { label: 'Heading', default: 'Join' },
      description: { label: 'Description', default: '' },
      button: { label: 'Button label', default: 'Join' }
    },
    module: 'export default { migrations: {}, register() {} }'
  }))
  const envelope = { format: 3 as const, payload: payload.toString('base64'), signature: sign(null, payload, keys.privateKey).toString('base64') }
  expect((await loadServerPlugin(envelope)).payload.id).toBe('r2-test-signup')
  await expect(loadServerPlugin({ ...envelope, payload: Buffer.concat([payload, Buffer.from(' ')]).toString('base64') }))
    .rejects.toThrow('trusted publisher')
  await expect(loadServerPlugin({ ...envelope, signature: sign(null, payload, otherPublisher.privateKey).toString('base64') }))
    .rejects.toThrow('trusted publisher')
})
