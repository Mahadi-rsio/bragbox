import type { ReactNode } from 'react'

type Field = { type: 'text' | 'textarea' | 'url'; label: string; default?: string }
type Fields = Record<string, Field>
export function defineBlock<F extends Fields>(block: {
  name: string; label: string; version: number; fields: F;
  render: (props: { [K in keyof F]: string }) => ReactNode
}) {
  return { ...block, render: (props: Record<string, string>) => block.render(props as { [K in keyof F]: string }) }
}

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

export const visualPlugins = [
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
] satisfies { id: string; name: string; version: string; description: string; block: (typeof registry)[number] }[]

export const contentPanel = defineBlock({
  name: 'r2-content-panel/panel', label: 'Content Panel', version: 1,
  fields: {
    title: { type: 'text', label: 'Heading', default: 'Share an update' },
    description: { type: 'textarea', label: 'Description' },
    label: { type: 'text', label: 'Link label' },
    href: { type: 'url', label: 'Link URL' }
  },
  render: ({ title, description, label, href }) => <section className="site-hero">
    {title && <h2>{title}</h2>}
    {description && <p className="site-copy">{description}</p>}
    {label && safeUrl(href) && <a className="site-button" href={safeUrl(href)}>{label}</a>}
  </section>
})
