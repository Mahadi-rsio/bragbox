import type { ReactNode } from 'react'
import { z } from 'zod'

type Field = { type: 'text' | 'textarea' | 'url'; label: string; default?: string }
type Fields = Record<string, Field>
export function defineBlock<F extends Fields>(block: {
  name: string; label: string; version: number; fields: F;
  render: (props: { [K in keyof F]: string }) => ReactNode
}) { return block }

export const blockSchema = z.object({
  id: z.string().uuid(), type: z.string().regex(/^[\w-]+\/[\w-]+$/).max(100),
  version: z.number().int().positive(), props: z.record(z.string().max(60), z.string().max(8000))
})
export const documentSchema = z.object({ schemaVersion: z.literal(1), blocks: z.array(blockSchema).max(100) })
export type Block = z.infer<typeof blockSchema>
export type BlockDocument = z.infer<typeof documentSchema>

export function safeUrl(value: string) {
  if (/^\/(?![\/\\])/.test(value) && !/[\\\s\x00-\x1f]/.test(value)) return value
  try { const url = new URL(value); if (['http:', 'https:'].includes(url.protocol)) return url.href } catch {}
  return undefined
}

export const registry = [
  defineBlock({ name: 'core/hero', label: 'Hero', version: 1, fields: {
    eyebrow: { type: 'text', label: 'Eyebrow', default: 'WELCOME' },
    title: { type: 'text', label: 'Title', default: 'Make something worth sharing.' },
    description: { type: 'textarea', label: 'Description', default: 'A place to introduce your website.' }
  }, render: ({ eyebrow, title, description }) => <section className="site-hero"><span>{eyebrow}</span><h1>{title}</h1><p>{description}</p></section> }),
  defineBlock({ name: 'core/heading', label: 'Heading', version: 1, fields: {
    text: { type: 'text', label: 'Content', default: 'Your heading' }
  }, render: ({ text }) => <h2>{text}</h2> }),
  defineBlock({ name: 'core/paragraph', label: 'Paragraph', version: 1, fields: {
    text: { type: 'textarea', label: 'Content', default: 'Tell your story here.' }
  }, render: ({ text }) => <p className="site-copy">{text}</p> }),
  defineBlock({ name: 'core/image', label: 'Image', version: 1, fields: {
    src: { type: 'url', label: 'Image URL' }, alt: { type: 'text', label: 'Alternative text' }
  }, render: ({ src, alt }) => safeUrl(src) ? <img className="site-image" src={safeUrl(src)} alt={alt} loading="lazy" /> : null }),
  defineBlock({ name: 'core/button', label: 'Button', version: 1, fields: {
    text: { type: 'text', label: 'Label', default: 'Learn more' }, href: { type: 'url', label: 'Destination', default: '/' }
  }, render: ({ href, text }) => <a className="site-button" href={safeUrl(href)}>{text}</a> }),
  defineBlock({ name: 'core/quote', label: 'Quote', version: 1, fields: {
    text: { type: 'textarea', label: 'Quotation', default: 'Make every word count.' }, citation: { type: 'text', label: 'Attribution' }
  }, render: ({ text, citation }) => <blockquote>{text}{citation && <footer>{citation}</footer>}</blockquote> }),
  defineBlock({ name: 'core/divider', label: 'Divider', version: 1, fields: {}, render: () => <hr /> }),
  defineBlock({ name: 'core/faq', label: 'FAQ', version: 1, fields: {
    question: { type: 'text', label: 'Question', default: 'What should visitors know?' },
    answer: { type: 'textarea', label: 'Answer', default: 'Add an answer here.' }
  }, render: ({ question, answer }) => <details><summary>{question}</summary><p>{answer}</p></details> })
] as { name: string; label: string; version: number; fields: Fields; render: (props: Record<string, string>) => ReactNode }[]

export function makeBlock(type: string): Block {
  const entry = registry.find(item => item.name === type)
  if (!entry) throw new Error('Unknown block')
  return { id: crypto.randomUUID(), type, version: entry.version, props: Object.fromEntries(Object.entries(entry.fields).map(([key, field]) => [key, field.default ?? ''])) }
}
export function RenderBlock({ block, editor = false }: { block: Block; editor?: boolean }) {
  const entry = registry.find(item => item.name === block.type && item.version === block.version)
  if (!entry) return editor ? <p>Unavailable block · {block.type}</p> : null
  return <>{entry.render(block.props)}</>
}
