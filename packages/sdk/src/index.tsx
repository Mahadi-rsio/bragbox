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
  wide: z.boolean().optional(), id: z.string().uuid(), type: z.string().regex(/^[\w-]+\/[\w-]+$/).max(100),
  version: z.number().int().positive(), props: z.record(z.string().max(60), z.string().max(8000))
})
export const documentSchema = z.object({ schemaVersion: z.literal(1), layout: z.object({ columns: z.number().int().min(1).max(4), gap: z.number().int().min(0).max(80) }).optional(), blocks: z.array(blockSchema).max(100) })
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

const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const
function hoursField(label: (typeof weekdays)[number], defaultHours = '9:00 AM – 5:00 PM'): Field {
  return { type: 'text', label, default: defaultHours }
}
const featureSlots = ['first', 'second', 'third'] as const

export const pluginCatalog = [
  {
    id: 'newsletter-signup', name: 'Newsletter Signup', version: '1.0.0', requiresPostgres: true,
    description: 'Collect opt-in email addresses and view subscribers in Studio.',
    block: defineBlock({
      name: 'newsletter-signup/form', label: 'Newsletter Signup', version: 1,
      fields: {
        title: { type: 'text', label: 'Heading', default: 'Join our newsletter' },
        description: { type: 'textarea', label: 'Description' },
        consent: { type: 'text', label: 'Consent text', default: 'I agree to receive the newsletter.' },
        button: { type: 'text', label: 'Button label', default: 'Subscribe' }
      },
      render: ({ title, description, consent, button }) => <form className="site-contact" method="post" action="/api/newsletter-signup/submit">
        <h2>{title}</h2>
        {description && <p className="site-copy">{description}</p>}
        <label>Email<input name="email" type="email" required maxLength={254} autoComplete="email" /></label>
        <label className="site-form-checkbox"><input name="consent" type="checkbox" required />{consent || 'I agree to receive the newsletter.'}</label>
        <label hidden>Leave this empty<input name="website" autoComplete="off" tabIndex={-1} /></label>
        <button className="site-button" type="submit">{button || 'Subscribe'}</button>
      </form>
    })
  },
  {
    id: 'feedback-collection', name: 'Feedback Collection', version: '1.0.0', requiresPostgres: true,
    description: 'Collect anonymous ratings and comments in a private feedback inbox.',
    block: defineBlock({
      name: 'feedback-collection/form', label: 'Feedback Collection', version: 1,
      fields: {
        title: { type: 'text', label: 'Heading', default: 'How did we do?' },
        question: { type: 'text', label: 'Rating question', default: 'How would you rate your experience?' },
        button: { type: 'text', label: 'Button label', default: 'Send feedback' }
      },
      render: ({ title, question, button }) => <form className="site-contact" method="post" action="/api/feedback-collection/submit">
        <h2>{title}</h2>
        <label>{question || 'Rating'}<select name="rating" required defaultValue="">
          <option value="" disabled>Choose a rating</option>
          <option value="1">1 of 5</option><option value="2">2 of 5</option><option value="3">3 of 5</option>
          <option value="4">4 of 5</option><option value="5">5 of 5</option>
        </select></label>
        <label>Comment (optional)<textarea name="message" maxLength={4000} rows={4} /></label>
        <label hidden>Leave this empty<input name="website" autoComplete="off" tabIndex={-1} /></label>
        <button className="site-button" type="submit">{button || 'Send feedback'}</button>
      </form>
    })
  },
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
  },
  {
    id: 'business-hours', name: 'Business Hours', version: '1.0.0',
    description: 'Show your weekly opening hours with an optional timezone and holiday note.',
    block: defineBlock({
      name: 'business-hours/schedule', label: 'Business Hours', version: 1,
      fields: {
        title: { type: 'text', label: 'Heading', default: 'Opening hours' },
        Monday: hoursField('Monday'),
        Tuesday: hoursField('Tuesday'),
        Wednesday: hoursField('Wednesday'),
        Thursday: hoursField('Thursday'),
        Friday: hoursField('Friday'),
        Saturday: hoursField('Saturday', 'Closed'),
        Sunday: hoursField('Sunday', 'Closed'),
        timezone: { type: 'text', label: 'Timezone' },
        note: { type: 'textarea', label: 'Holiday or appointment note' }
      },
      render: props => <section className="site-hours">
        {props.title && <h2>{props.title}</h2>}
        {props.timezone && <p>{props.timezone}</p>}
        <dl>{weekdays.filter(day => props[day]?.trim()).map(day =>
          <div key={day}><dt>{day}</dt><dd>{props[day]}</dd></div>
        )}</dl>
        {props.note && <p className="site-copy">{props.note}</p>}
      </section>
    })
  },
  {
    id: 'feature-cards', name: 'Feature Cards', version: '1.0.0',
    description: 'Show up to three services or features, each with its own description and optional link.',
    block: defineBlock({
      name: 'feature-cards/grid', label: 'Feature Cards', version: 1,
      fields: {
        title: { type: 'text', label: 'Section heading', default: 'What we offer' },
        firstTitle: { type: 'text', label: 'First card heading', default: 'Our services' },
        firstText: { type: 'textarea', label: 'First card description' },
        firstLink: { type: 'url', label: 'First card link' },
        secondTitle: { type: 'text', label: 'Second card heading', default: 'Our process' },
        secondText: { type: 'textarea', label: 'Second card description' },
        secondLink: { type: 'url', label: 'Second card link' },
        thirdTitle: { type: 'text', label: 'Third card heading', default: 'Our work' },
        thirdText: { type: 'textarea', label: 'Third card description' },
        thirdLink: { type: 'url', label: 'Third card link' }
      },
      render: props => <section>
        {props.title && <h2>{props.title}</h2>}
        <div className="site-feature-grid">{featureSlots.map(slot => {
          const title = props[`${slot}Title`]
          const description = props[`${slot}Text`]
          const link = safeUrl(props[`${slot}Link`])
          if (!title.trim() && !description.trim()) return null
          return <article key={slot}>
            {title && <h3>{link ? <a href={link}>{title}</a> : title}</h3>}
            {description && <p className="site-copy">{description}</p>}
            {!title && link && <a href={link} aria-label={`Learn more about the ${slot} feature`}>Learn more</a>}
          </article>
        })}</div>
      </section>
    })
  },
  {
    id: 'testimonial', name: 'Testimonial', version: '1.0.0',
    description: 'Display a customer quote with a name, role, and optional portrait.',
    block: defineBlock({
      name: 'testimonial/quote', label: 'Testimonial', version: 1,
      fields: {
        quote: { type: 'textarea', label: 'Customer quote', default: 'Add an approved customer quote.' },
        name: { type: 'text', label: 'Customer name' },
        role: { type: 'text', label: 'Role or company' },
        portrait: { type: 'url', label: 'Portrait URL' },
        portraitAlt: { type: 'text', label: 'Portrait alternative text' }
      },
      render: ({ quote, name, role, portrait, portraitAlt }) => {
        const image = safeUrl(portrait)
        return <figure className="site-testimonial">
          <blockquote className="site-copy">{quote}</blockquote>
          {(image || name || role) && <figcaption>
            {image && <img src={image} alt={portraitAlt} width={48} height={48} loading="lazy" />}
            <div>{name && <strong>{name}</strong>}{role && <span>{role}</span>}</div>
          </figcaption>}
        </figure>
      }
    })
  }
] satisfies { id: string; name: string; version: string; description: string; requiresPostgres?: boolean; block: (typeof registry)[number] }[]

export const remotePluginId = z.string().regex(/^r2-[a-z0-9]+(?:-[a-z0-9]+)*$/).max(60)
export const coreReleaseId = 'nova-core'
export const remoteRelease = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(60),
  version: z.string().regex(/^\d+\.\d+\.\d+$/).max(30),
  name: z.string().min(1).max(80),
  description: z.string().min(1).max(300)
})
const remoteField = z.object({ label: z.string().min(1).max(60), default: z.string().max(1000) }).strict()
const panelPackage = remoteRelease.extend({
  id: remotePluginId,
  format: z.literal(1),
  block: z.object({
    layout: z.literal('panel'),
    title: remoteField,
    description: remoteField,
    label: remoteField,
    href: remoteField
  }).strict()
}).strict()
const nativePackage = remoteRelease.extend({
  format: z.literal(2),
  blocks: z.array(z.object({
    name: z.string().max(100),
    label: z.string().min(1).max(80),
    version: z.number().int().positive(),
    fields: z.record(z.string().max(60), z.object({
      type: z.enum(['text', 'textarea', 'url']),
      label: z.string().min(1).max(80),
      default: z.string().max(8000).optional()
    }).strict())
  }).strict()).min(1).max(16)
}).strict()

export const serverPluginManifest = remoteRelease.extend({
  id: remotePluginId,
  format: z.literal(3),
  appOperations: z.record(z.string().regex(/^[a-z][a-z0-9_-]{0,59}$/), z.object({
    input: z.record(z.string().regex(/^[a-z][a-z0-9_-]{0,59}$/), z.enum(['string', 'number', 'boolean'])),
    output: z.record(z.string().regex(/^[a-z][a-z0-9_-]{0,59}$/), z.enum(['string', 'number', 'boolean']))
  })).optional(),
  block: z.object({
    layout: z.literal('signup'),
    title: remoteField,
    description: remoteField,
    button: remoteField
  }).strict()
})
export const remotePackageSchema = z.discriminatedUnion('format', [panelPackage, nativePackage, serverPluginManifest])
export type RemotePackage = z.infer<typeof remotePackageSchema>

export function nativeDefinitions(id: string) {
  const plugin = pluginCatalog.find(item => item.id === id)
  return id === coreReleaseId ? registry : plugin ? [plugin.block] : []
}

export function compatiblePackage(pkg: RemotePackage) {
  if (pkg.format !== 2) return true
  const expected = nativeDefinitions(pkg.id)
  return pkg.blocks.length === expected.length && expected.every(definition => {
    const matches = pkg.blocks.filter(block => block.name === definition.name && block.version === definition.version)
    if (matches.length !== 1) return false
    const fields = matches[0].fields
    return Object.keys(fields).length === Object.keys(definition.fields).length
      && Object.entries(definition.fields).every(([key, field]) => fields[key]?.type === field.type)
  })
}

function remoteBlock(plugin: z.infer<typeof panelPackage>) {
  const { title, description, label, href } = plugin.block
  return defineBlock({
    name: `${plugin.id}/panel`, label: plugin.name, version: 1,
    fields: {
      title: { ...title, type: 'text' },
      description: { ...description, type: 'textarea' },
      label: { ...label, type: 'text' },
      href: { ...href, type: 'url' }
    },
    render: props => <section className="site-hero">
      {props.title && <h2>{props.title}</h2>}
      {props.description && <p className="site-copy">{props.description}</p>}
      {props.label && safeUrl(props.href) && <a className="site-button" href={safeUrl(props.href)}>{props.label}</a>}
    </section>
  })
}

function serverPluginBlock(plugin: z.infer<typeof serverPluginManifest>) {
  const { title, description, button } = plugin.block
  return defineBlock({
    name: `${plugin.id}/signup`, label: plugin.name, version: 1,
    fields: {
      title: { ...title, type: 'text' },
      description: { ...description, type: 'textarea' },
      button: { ...button, type: 'text' }
    },
    render: props => <form className="site-contact" method="post" action={`/api/extensions/${plugin.id}/submit`}>
      {props.title && <h2>{props.title}</h2>}
      {props.description && <p className="site-copy">{props.description}</p>}
      <label>Email<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
      <label hidden>Leave empty<input name="website" tabIndex={-1} autoComplete="off" /></label>
      <button className="site-button" type="submit">{props.button || 'Join'}</button>
    </form>
  })
}

export function availableBlocks(activePlugins: readonly string[] = [], remotePackages: readonly RemotePackage[] = []): typeof registry {
  const definitions = [...registry, ...pluginCatalog.filter(plugin => activePlugins.includes(plugin.id)).map(plugin => plugin.block)]
  const downloaded = remotePackages.flatMap(pkg => pkg.format === 2 ? pkg.blocks : [])
  return [
    ...definitions.map(definition => {
      const block = downloaded.find(item => item.name === definition.name && item.version === definition.version)
      return block ? { ...definition, label: block.label, fields: block.fields } : definition
    }),
    ...remotePackages.flatMap<(typeof registry)[number]>(pkg => {
      if (pkg.format === 1) return [remoteBlock(pkg)]
      if (pkg.format === 3) return [serverPluginBlock(pkg)]
      return []
    })
  ]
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

export function Layout({ document, children }: { document: BlockDocument; children: ReactNode }) {
  if (!document.layout) return <>{children}</>
  const style = { '--columns': document.layout.columns, '--spacing': document.layout.gap + 'px' }
  return <div className="site-grid" style={style as import('react').CSSProperties}>{children}</div>
}
