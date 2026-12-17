import { z } from 'zod'

export const packageName = z.string().regex(/^[a-z][a-z0-9-]{0,23}$/)
export const releaseVersion = z.string().regex(/^(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})$/)
const pinType = z.enum(['string', 'number', 'boolean'])
export type PinType = z.infer<typeof pinType>
const actionFields = z.record(packageName, pinType)
  .refine(fields => Object.keys(fields).length <= 20)
const blueprintContract = z.object({
  inputs: actionFields.default({}),
  events: z.record(packageName, actionFields).refine(events => Object.keys(events).length <= 20).default({})
})
const field = z.object({
  label: z.string().min(1).max(80),
  type: z.enum(['text', 'textarea', 'url']),
  default: z.string().max(4000).optional()
})
const releaseIdentity = z.object({
  publisher: packageName,
  package: packageName,
  version: releaseVersion,
  name: z.string().min(1).max(100),
  description: z.string().max(500)
})
export const blockRelease = releaseIdentity.extend({
  format: z.literal(1),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  blocks: z.array(z.object({
    id: packageName,
    label: z.string().min(1).max(80),
    blueprint: blueprintContract.optional(),
    fields: z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,39}$/), field).refine(fields => Object.keys(fields).length <= 24 &&
      !Object.keys(fields).some(key => ['id', 'children', 'secondary', 'puck', 'editMode', 'constructor'].includes(key)))
  })).min(1).max(20)
}).refine(release => new Set(release.blocks.map(block => block.id)).size === release.blocks.length)

export const releaseReference = z.string().refine(value => {
  const parts = value.split('/')
  return parts.length === 3 && packageName.safeParse(parts[0]).success &&
    packageName.safeParse(parts[1]).success && releaseVersion.safeParse(parts[2]).success
})
const integrationRelease = releaseIdentity.extend({
  format: z.literal(2),
  endpoint: z.url({ protocol: /^https$/ }).refine(value => {
    const url = new URL(value)
    return !url.username && !url.password && !url.port && !url.hash && !url.search &&
      /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) && !/\.(?:localhost|local|internal|test|invalid|example)$/i.test(url.hostname)
  }),
  actions: z.record(packageName, z.object({ input: actionFields, output: actionFields }))
    .refine(actions => Object.keys(actions).length > 0 && Object.keys(actions).length <= 20)
})
const submissionField = z.object({
  label: z.string().min(1).max(80),
  type: z.enum(['text', 'email', 'textarea']),
  maxLength: z.number().int().min(1).max(4000),
  required: z.boolean()
})
export const backendRelease = releaseIdentity.extend({
  format: z.literal(3),
  sdkVersion: z.literal(1),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  backendSha256: z.string().regex(/^[a-f0-9]{64}$/),
  blocks: z.array(z.object({
    id: packageName,
    label: z.string().min(1).max(80),
    fields: z.partialRecord(z.enum(['title', 'description']), field)
  })).length(1),
  form: z.object({
    id: packageName,
    fields: z.record(packageName, submissionField).refine(fields => {
      const keys = Object.keys(fields)
      return keys.length >= 1 && keys.length <= 12 && !keys.includes('constructor')
    })
  })
})
export type BackendRelease = z.infer<typeof backendRelease>
export const marketplaceRelease = z.union([blockRelease, integrationRelease, backendRelease])
export function blockPack(release: MarketplaceRelease): BlockRelease | undefined {
  if (release.format === 2) return undefined
  const { publisher, package: name, version, description, blocks, sha256 } = release
  return { publisher, package: name, name: release.name, version, description, blocks, sha256, format: 1,
    ...(release.format === 3 && { publicForm: true }) }
}
export type MarketplaceRelease = z.infer<typeof marketplaceRelease>
export const signedBlockRelease = z.object({ payload: z.base64().max(180_000), signature: z.base64().length(88) })
export type BlockRelease = z.infer<typeof blockRelease> & { publicForm?: boolean }
export type MarketplaceListing = MarketplaceRelease & { installed: boolean; active: boolean }
export const releasePath = (release: Pick<BlockRelease, 'publisher' | 'package' | 'version'>) =>
  `${release.publisher}/${release.package}/${release.version}`
export const maxBundleBytes = 512 * 1024

export type BlueprintIntegration = Pick<z.infer<typeof integrationRelease>, 'name' | 'publisher' | 'package' | 'version' | 'actions'>
