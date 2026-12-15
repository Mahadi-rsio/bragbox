import type { ReactNode } from 'react'
import { z } from 'zod'

type Field = { type: 'text' | 'textarea' | 'url'; label: string; default?: string }
type Fields = Record<string, Field>
export function defineBlock<F extends Fields>(block: {
  name: string; label: string; version: number; fields: F;
  render: (props: { [K in keyof F]: string }) => ReactNode
}) {
  return { ...block, render: (props: Record<string, string>) => block.render(props as { [K in keyof F]: string }) }
}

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

export const pluginCatalog = [
  {
    id: 'contact-form', name: 'Contact Form', version: '1.0.0', requiresPostgres: true,
    description: 'Collect visitor messages in a PostgreSQL-backed inbox.',
    block: defineBlock({
      name: 'contact-form/form', label: 'Contact Form', version: 1,
      fields: {
        title: { type: 'text', label: 'Heading', default: 'Get in touch' },
        button: { type: 'text', label: 'Button label', default: 'Send message' }
      },
      render: ({ title, button }) => <form className="site-contact" method="post" action="/api/contact-form/submit">
        <h2>{title}</h2>
        <label>Name<input name="name" required maxLength={120} autoComplete="name" /></label>
        <label>Email<input name="email" type="email" required maxLength={254} autoComplete="email" /></label>
        <label>Message<textarea name="message" required maxLength={4000} rows={5} /></label>
        <label hidden>Leave this empty<input name="website" autoComplete="off" tabIndex={-1} /></label>
        <button className="site-button" type="submit">{button}</button>
      </form>
    })
  },
  {
    id: 'announcement', name: 'Announcement Bar', version: '1.0.0',
    description: 'Add a notice and an optional link anywhere on a page.',
    block: defineBlock({
      name: 'announcement/bar', label: 'Announcement Bar', version: 1,
      fields: {
        message: { type: 'text', label: 'Message', default: 'We have something new to share.' },
        label: { type: 'text', label: 'Link label' },
        href: { type: 'url', label: 'Link URL' }
      },
      render: ({ message, label, href }) => <aside className="site-announcement">{message}{label && safeUrl(href) && <> <a href={safeUrl(href)}>{label}</a></>}</aside>
    })
  },
  {
    id: 'call-to-action', name: 'Call to Action', version: '1.0.0',
    description: 'Add a headline, short description, and a button for the next step.',
    block: defineBlock({
      name: 'call-to-action/banner', label: 'Call to Action', version: 1,
      fields: {
        title: { type: 'text', label: 'Heading', default: 'Ready to get started?' },
        text: { type: 'textarea', label: 'Description' },
        label: { type: 'text', label: 'Button label', default: 'Find out more' },
        href: { type: 'url', label: 'Button URL', default: '/' }
      },
      render: ({ title, text, label, href }) => <section className="site-hero"><h2>{title}</h2><p>{text}</p>{label && safeUrl(href) && <a className="site-button" href={safeUrl(href)}>{label}</a>}</section>
    })
  }
] satisfies { id: string; name: string; version: string; description: string; requiresPostgres?: boolean; block: (typeof registry)[number] }[]

export function availableBlocks(activePlugins: readonly string[] = []): typeof registry {
  return [...registry, ...pluginCatalog.filter(plugin => activePlugins.includes(plugin.id)).map(plugin => plugin.block)]
}

export function makeBlock(type: string, definitions = registry): Block {
  const entry = definitions.find(item => item.name === type)
  if (!entry) throw new Error('Unknown block')
  return { id: crypto.randomUUID(), type, version: entry.version, props: Object.fromEntries(Object.entries(entry.fields).map(([key, field]) => [key, field.default ?? ''])) }
}
export function RenderBlock({ block, editor = false, definitions = registry }: { block: Block; editor?: boolean; definitions?: typeof registry }) {
  const entry = definitions.find(item => item.name === block.type && item.version === block.version)
  if (!entry) return editor ? <p>Unavailable block · {block.type}. Its saved values are retained.</p> : null
  const defaults = Object.fromEntries(Object.entries(entry.fields).map(([key, field]) => [key, field.default ?? '']))
  return <>{entry.render({ ...defaults, ...block.props })}</>
}
