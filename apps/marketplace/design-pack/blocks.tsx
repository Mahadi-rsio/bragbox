import type { Config } from '@puckeditor/core'
import './blocks.css'

function safeUrl(value: string) {
  if (/^\/(?![\/\\])/.test(value) && !/[\\\s\x00-\x1f]/.test(value)) return value
  if (!URL.canParse(value)) return undefined
  const url = new URL(value)
  return ['https:', 'http:'].includes(url.protocol) ? url.href : undefined
}

const text = (label: string) => ({ type: 'text' as const, label })
const textarea = (label: string) => ({ type: 'textarea' as const, label })

function BlockLink({ label, url }: { label: string; url: string }) {
  const href = safeUrl(url)
  return href && label ? <a className="design-block-link" href={href}>{label}<span aria-hidden="true"> →</span></a> : null
}

export const designBlocks = {
  DesignHero: {
    label: 'Landing Hero',
    fields: {
      title: text('Heading'), description: textarea('Description'),
      linkLabel: text('Button label'), linkUrl: text('Button destination'),
      imageUrl: text('Image URL'), imageAlt: text('Image alternative text')
    },
    defaultProps: {
      title: 'Give your team a place to do great work',
      description: 'Bring projects, updates, and next steps together so everyone knows where to start.',
      linkLabel: 'Explore the workspace', linkUrl: '/', imageUrl: '', imageAlt: ''
    },
    render: ({ title, description, linkLabel, linkUrl, imageUrl, imageAlt }) => {
      const image = safeUrl(imageUrl)
      return <section className="design-block design-block-hero">
        <div>
          <h2>{title}</h2>
          {description && <p>{description}</p>}
          <BlockLink label={linkLabel} url={linkUrl} />
        </div>
        {image && <img src={image} alt={imageAlt} />}
      </section>
    }
  },
  DesignFeatures: {
    label: 'Feature Grid',
    fields: {
      title: text('Section heading'),
      firstTitle: text('First feature heading'), firstDescription: textarea('First feature description'),
      secondTitle: text('Second feature heading'), secondDescription: textarea('Second feature description'),
      thirdTitle: text('Third feature heading'), thirdDescription: textarea('Third feature description')
    },
    defaultProps: {
      title: 'Built for the way your team works',
      firstTitle: 'Plan together', firstDescription: 'Give every project a clear owner and a shared plan.',
      secondTitle: 'Stay in sync', secondDescription: 'Keep decisions and updates where everyone can find them.',
      thirdTitle: 'See what’s next', thirdDescription: 'Spot upcoming deadlines and follow through on the work that matters.'
    },
    render: ({ title, firstTitle, firstDescription, secondTitle, secondDescription, thirdTitle, thirdDescription }) =>
      <section className="design-block">
        <h2>{title}</h2>
        <div className="design-block-grid">
          {[[firstTitle, firstDescription], [secondTitle, secondDescription], [thirdTitle, thirdDescription]]
            .map(([heading, description], index) => (heading || description) && <div className="design-block-card" key={index}>
              {heading && <h3>{heading}</h3>}
              {description && <p>{description}</p>}
            </div>)}
        </div>
      </section>
  },
  DesignMetrics: {
    label: 'Metric Cards',
    fields: {
      title: text('Section heading'),
      firstValue: text('First value'), firstLabel: text('First label'),
      secondValue: text('Second value'), secondLabel: text('Second label'),
      thirdValue: text('Third value'), thirdLabel: text('Third label')
    },
    defaultProps: {
      title: 'Project snapshot',
      firstValue: '12', firstLabel: 'Active projects',
      secondValue: '4', secondLabel: 'Due this week',
      thirdValue: '28', thirdLabel: 'Completed this month'
    },
    render: ({ title, firstValue, firstLabel, secondValue, secondLabel, thirdValue, thirdLabel }) =>
      <section className="design-block">
        <h2>{title}</h2>
        <dl className="design-block-grid">
          {[[firstValue, firstLabel], [secondValue, secondLabel], [thirdValue, thirdLabel]]
            .map(([value, label], index) => label && <div className="design-block-card design-block-metric" key={index}>
              <dt>{label}</dt><dd>{value}</dd>
            </div>)}
        </dl>
      </section>
  },
  DesignFaq: {
    label: 'FAQ Accordion',
    fields: {
      title: text('Section heading'),
      firstQuestion: text('First question'), firstAnswer: textarea('First answer'),
      secondQuestion: text('Second question'), secondAnswer: textarea('Second answer'),
      thirdQuestion: text('Third question'), thirdAnswer: textarea('Third answer')
    },
    defaultProps: {
      title: 'Frequently asked questions',
      firstQuestion: 'Where should I start?', firstAnswer: 'Open the workspace and choose the project you’re working on.',
      secondQuestion: 'How can I invite someone?', secondAnswer: 'Ask a workspace manager to add them from the Members panel.',
      thirdQuestion: 'Who can update a task?', thirdAnswer: 'Managers can edit task details. Members can update task status.'
    },
    render: ({ title, firstQuestion, firstAnswer, secondQuestion, secondAnswer, thirdQuestion, thirdAnswer }) =>
      <section className="design-block">
        <h2>{title}</h2>
        <div className="design-block-faq">
          {[[firstQuestion, firstAnswer], [secondQuestion, secondAnswer], [thirdQuestion, thirdAnswer]]
            .map(([question, answer], index) => question && <details key={index}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>)}
        </div>
      </section>
  },
  DesignCallToAction: {
    label: 'Call to Action',
    fields: {
      title: text('Heading'), description: textarea('Description'),
      linkLabel: text('Button label'), linkUrl: text('Button destination')
    },
    defaultProps: {
      title: 'Ready to get started?', description: 'Open the workspace to see what’s on your team’s list.',
      linkLabel: 'Open workspace', linkUrl: '/'
    },
    render: ({ title, description, linkLabel, linkUrl }) => <section className="design-block design-block-cta">
      <div><h2>{title}</h2>{description && <p>{description}</p>}</div>
      <BlockLink label={linkLabel} url={linkUrl} />
    </section>
  }
} satisfies Config['components']
