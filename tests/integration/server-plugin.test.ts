import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { loadNodePlugin } from '../../apps/server/src/node-plugin-loader'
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
  expect((await loadServerPlugin(envelope, loadNodePlugin)).payload.id).toBe('r2-test-signup')
  await expect(loadServerPlugin({ ...envelope, payload: Buffer.concat([payload, Buffer.from(' ')]).toString('base64') }, loadNodePlugin))
    .rejects.toThrow('trusted publisher')
  await expect(loadServerPlugin({ ...envelope, signature: sign(null, payload, otherPublisher.privateKey).toString('base64') }, loadNodePlugin))
    .rejects.toThrow('trusted publisher')
  const legacy = JSON.parse(payload.toString())
  const { module, ...manifest } = legacy
  const artifact = Buffer.from(module)
  const detached = Buffer.from(JSON.stringify({ ...manifest, moduleSha256: createHash('sha256').update(artifact).digest('hex') }))
  const release = {
    format: 3 as const, payload: detached.toString('base64'), signature: sign(null, detached, keys.privateKey).toString('base64'),
    artifact: artifact.toString('base64')
  }
  expect((await loadServerPlugin(release, loadNodePlugin)).payload.id).toBe('r2-test-signup')
  await expect(loadServerPlugin({ ...release, artifact: Buffer.from('export default null').toString('base64') }, loadNodePlugin)).rejects.toThrow('checksum mismatch')
  await expect(loadServerPlugin({ ...release, artifact: undefined }, loadNodePlugin)).rejects.toThrow('checksum mismatch')

})
