import { z } from 'zod'

export const blockSchema = z.object({
  wide: z.boolean().optional(), id: z.string().uuid(), type: z.string().regex(/^[\w-]+\/[\w-]+$/).max(100),
  version: z.number().int().positive(), props: z.record(z.string().max(60), z.string().max(8000))
})
export const documentSchema = z.object({ schemaVersion: z.literal(1), layout: z.object({ columns: z.number().int().min(1).max(4), gap: z.number().int().min(0).max(80) }).optional(), blocks: z.array(blockSchema).max(100) })
export type Block = z.infer<typeof blockSchema>
export type BlockDocument = z.infer<typeof documentSchema>
