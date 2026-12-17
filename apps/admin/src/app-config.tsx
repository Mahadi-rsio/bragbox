import type { useBlueprint } from './blueprint-runtime'
import { appRequest } from './app-request'
import { releasePath, type BlockRelease } from '../../../packages/sdk/src/marketplace'
import { MarketplaceBlock } from './marketplace-block'
import { simpleAuthRelease } from '../../../packages/sdk/src/simple-auth'
import { MediaPicker } from './MediaPicker'
import { createContext, useContext, useEffect, useState, type FormEvent } from 'react'
import { type Config, type Data, type SlotComponent } from '@puckeditor/core'
import type { AppNode, Application, Collection, RecordRow, Scalar } from '../../../packages/sdk/src/application'
import { Badge, Button, Card, Dialog, Input } from './app-ui'

export type Runtime = {
  document: Application
  slug: string
  role: 'manager' | 'member' | 'guest'
  user: { id: string; name: string } | null
  members: { id: string; name: string }[]
  readOnly: boolean
  blueprint?: ReturnType<typeof useBlueprint>
  recordId: string
  state: Record<string, Scalar>
  set: (key: string, value: Scalar) => void
  query: (name: string, filter: string, page: number) => Promise<{ rows: RecordRow[]; more: boolean }>
  revision: number
  row: (collection: string, id: string) => Promise<RecordRow>
  action: (id: string, input?: { id?: string; version?: number; values?: Record<string, Scalar> }, valid?: boolean) => Promise<void>
}
export const RuntimeContext = createContext<Runtime | null>(null)

// Puck uses colons to separate a component ID from its drop zone.
const puckPrefix = 'puck-safe-'
function toPuckKey(value: string) {
  return value.includes(':') || value.startsWith(puckPrefix)
    ? puckPrefix + value.replaceAll('_', '_u').replaceAll(':', '_c')
    : value
}
function fromPuckKey(value: string) {
  return value.startsWith(puckPrefix)
    ? value.slice(puckPrefix.length).replace(/_([cu])/g, (_, code) => code === 'c' ? ':' : '_')
    : value
}
export function toPuck(nodes: AppNode[]): Data {
  function convert(items: AppNode[]): Data['content'] {
    return items.map(item => ({
      type: toPuckKey(item.type),
      props: { ...item.props, id: toPuckKey(item.id), ...(item.slots && { children: convert(item.slots.children),
        ...(item.slots.secondary && { secondary: convert(item.slots.secondary) }) }) }
    }))
  }
  return { root: { props: {} }, content: convert(nodes) }
}
export function fromPuck(data: Data): AppNode[] {
  function convert(items: Data['content']): AppNode[] {
    return items.map(({ type, props }) => {
      const { id, children, secondary, ...rest } = props
      const values = Object.fromEntries(Object.entries(rest).filter((entry): entry is [string, Scalar] => {
        const value = entry[1]
        return value === null || ['string', 'boolean', 'number'].includes(typeof value)
      }))
      return { id: fromPuckKey(id), type: fromPuckKey(type), props: values, ...((Array.isArray(children) || Array.isArray(secondary)) && {
        slots: { children: Array.isArray(children) ? convert(children) : [],
          ...(Array.isArray(secondary) && { secondary: convert(secondary) }) }
      }) }
    })
  }
  return convert(data.content)
}
const text = (label: string) => ({ type: 'text' as const, label })
const slot = { children: { type: 'slot' as const } }
function binding(value: string, runtime: Runtime | null) {
  if (!runtime) return value
  return value.replace(/\{\{\s*(state\.[a-z0-9_-]+|user\.(?:id|name)|route\.id|role\.manager|result\.[a-z0-9_-]+\.[a-z0-9_-]+)\s*\}\}/gi, (_, path: string) => {
    if (path === 'user.id') return runtime.user?.id ?? ''
    if (path === 'user.name') return runtime.user?.name ?? ''
    if (path === 'route.id') return runtime.recordId
    if (path === 'role.manager') return String(runtime.role === 'manager')
    return String(runtime.state[path.startsWith('state.') ? path.slice(6) : path] ?? '')
  })
}
function BoundText({ text: value, heading }: { text: string; heading?: boolean }) {
  const runtime = useContext(RuntimeContext)
  return heading ? <h2>{binding(value, runtime)}</h2> : <p>{binding(value, runtime)}</p>
}
function Navigation() {
  const runtime = useContext(RuntimeContext)
  return <nav aria-label="App screens" className="flex flex-wrap gap-3">{runtime?.document.screens.filter(screen => screen.path !== '/task' && (runtime.role === 'manager' || screen.path !== '/new')).map(screen =>
    <Button asChild variant="outline" key={screen.path}><a href={`/apps/${runtime.slug}${screen.path}`}>{screen.title}</a></Button>
  ) ?? <span>App navigation</span>}</nav>
}
export function appScreenNodes(shared: AppNode[], screen: AppNode[]) {
  return [...shared.filter(node => node.type !== 'Footer'), ...screen, ...shared.filter(node => node.type === 'Footer')]
}

function HeaderBlock({ brand, tagline, navigation }: { brand: string; tagline: string; navigation: string }) {
  const runtime = useContext(RuntimeContext)
  return <header className="app-header-block">
    <div>
      {runtime ? <a className="app-header-brand" href={`/apps/${runtime.slug}/`}>{binding(brand, runtime)}</a>
        : <strong className="app-header-brand">{brand}</strong>}
      {tagline && <p>{binding(tagline, runtime)}</p>}
    </div>
    {navigation === 'show' && <Navigation />}
  </header>
}

function FooterBlock({ brand, note, linkLabel, linkUrl }: { brand: string; note: string; linkLabel: string; linkUrl: string }) {
  const runtime = useContext(RuntimeContext)
  let href: string | undefined
  try {
    const url = new URL(linkUrl)
    if (['https:', 'http:', 'mailto:'].includes(url.protocol)) href = url.href
  } catch { /* Empty or invalid links have no action. */ }
  return <footer className="app-footer-block">
    <div><strong>{binding(brand, runtime)}</strong>{note && <p>{binding(note, runtime)}</p>}</div>
    {href && linkLabel && <a href={href}>{linkLabel}</a>}
  </footer>
}

function Filter({ label, stateKey, query }: { label: string; stateKey: string; query: string }) {
  const runtime = useContext(RuntimeContext)
  const definition = runtime?.document.queries[query]
  const field = runtime?.document.collections.find(item => item.id === definition?.collection)?.fields.find(item => item.name === definition?.filter)
  return <label>{label}<select value={String(runtime?.state[stateKey] ?? '')} onChange={e => runtime?.set(stateKey, e.target.value)}>
    <option value="">All</option>{field?.options.map(option => <option key={option}>{option}</option>)}
  </select></label>
}
function CollectionList({ query, detailPath, filterKey, columns }: { query: string; detailPath: string; filterKey: string; columns: string }) {
  const runtime = useContext(RuntimeContext)
  const filter = String(runtime?.state[filterKey] ?? '')
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<{ rows: RecordRow[]; more: boolean }>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const fetchRows = runtime?.role === 'guest' ? undefined : runtime?.query
  useEffect(() => { setPage(1) }, [filter])
  useEffect(() => {
    if (!fetchRows || runtime?.readOnly) return
    let live = true
    setResult(undefined)
    setError('')
    void fetchRows(query, filter, page).then(value => { if (live) setResult(value) })
      .catch(error => { if (live) setError(error.message) })
    return () => { live = false }
  }, [fetchRows, query, filter, page, retry, runtime?.revision, runtime?.readOnly])
  if (!runtime || runtime.readOnly) return <Card>Collection list</Card>
  if (runtime.role === 'guest') return null
  if (error) return <Card><p role="alert">{error}</p><Button onClick={() => setRetry(retry + 1)}>Retry</Button></Card>
  if (!result) return <p role="status">Loading records…</p>
  if (!result.rows.length && page === 1) return <Card>No records match this view.</Card>
  const fields = runtime.document.collections.find(collection => collection.id === runtime.document.queries[query]?.collection)?.fields ?? []
  const requested = columns.split(',').map(key => key.trim()).filter(Boolean)
  const selected = requested.flatMap(key => fields.filter(field => field.name === key))
  const displayFields = selected.length ? selected : fields.slice(0, 3)
  return <Card className="overflow-auto">
    <table className="w-full text-left"><thead><tr>{displayFields.map(field => <th key={field.name}>{field.label}</th>)}</tr></thead><tbody>
      {result.rows.map(record => <tr key={record.id} className="border-t border-border">
        {displayFields.map((field, index) => {
          const value = record.values[field.name]
          const label = field.type === 'user' ? runtime.members.find(member => member.id === value)?.name ?? 'Unassigned' : String(value ?? '')
          return <td key={field.name} className="py-2">{index === 0 && detailPath
            ? <a href={`/apps/${runtime.slug}${detailPath}?id=${encodeURIComponent(record.id)}`}>{label || record.id}</a>
            : field.type === 'select' ? <Badge>{label}</Badge> : label}</td>
        })}
      </tr>)}
    </tbody></table>
    <div className="flex gap-2"><Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
      <Button variant="outline" disabled={!result.more} onClick={() => setPage(page + 1)}>Next</Button></div>
  </Card>
}
function RecordForm({ collection, action, removeAction, record, submitLabel, removeLabel }: { collection: string; action: string; removeAction: string; record: boolean; submitLabel: string; removeLabel: string }) {
  const runtime = useContext(RuntimeContext)
  const id = record ? runtime?.recordId : undefined
  const [row, setRow] = useState<RecordRow>()
  const [error, setError] = useState('')
  const fetchRow = runtime?.role === 'guest' ? undefined : runtime?.row
  useEffect(() => {
    if (!id || !fetchRow || runtime?.readOnly) return
    let live = true
    void fetchRow(collection, id).then(value => { if (live) setRow(value) }).catch(error => { if (live) setError(error.message) })
    return () => { live = false }
  }, [fetchRow, id, collection, runtime?.readOnly, runtime?.revision])
  const fields = runtime?.document.collections.find(item => item.id === collection)?.fields
  if (!runtime || runtime.readOnly) return <Card>Collection form</Card>
  if (runtime.role === 'guest') return null
  if (error) return <p role="alert">{error}</p>
  if (record && !id) return <p role="status">Select a record first.</p>
  if (id && !row) return <p role="status">Loading record…</p>
  if (!fields) return <p role="alert">Collection unavailable.</p>
  const editable = runtime.role === 'manager' ? fields : fields.filter(field => field.name === 'status')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const values = Object.fromEntries(editable.map(field => [field.name, inputValue(field, data)]))
    void runtime!.action(action, { id, version: row?.version, values }, event.currentTarget.checkValidity())
  }
  return <Card><form key={row?.version} onSubmit={submit} className="grid gap-3">
    {fields.map(field => {
      const value = row?.values[field.name]
      const enabled = editable.includes(field)
      return <label key={field.name}>{field.label}
        {field.type === 'select' || field.type === 'user' ? <select aria-label={field.label} name={field.name} disabled={!enabled} required={field.required} defaultValue={String(value ?? (field.required ? field.options[0] ?? '' : ''))}>
          <option value="">Choose…</option>{field.type === 'user' ? runtime.members.map(member => <option key={member.id} value={member.id}>{member.name}</option>)
            : field.options.map(option => <option key={option}>{option}</option>)}
        </select> : field.type === 'boolean' ? <input name={field.name} type="checkbox" disabled={!enabled} defaultChecked={Boolean(value)} />
          : <Input name={field.name} disabled={!enabled} required={field.required} type={field.type === 'date' || field.type === 'number' ? field.type : 'text'} defaultValue={String(value ?? '')} />}
      </label>
    })}
    <Button type="submit">{submitLabel || 'Save'}</Button>
    {row && removeAction && runtime.role === 'manager' && <Button type="button" variant="outline" onClick={() => {
      if (confirm('Delete this record?')) void runtime.action(removeAction, { id, version: row.version })
    }}>{removeLabel || 'Delete'}</Button>}
  </form></Card>
}
function inputValue(field: Collection['fields'][number], data: FormData): Scalar {
  const value = String(data.get(field.name) ?? '')
  if (field.type === 'boolean') return data.has(field.name)
  if (!value && !field.required) return null
  return field.type === 'number' ? Number(value) : value
}
function ActionButton({ label, action, visibility }: { label: string; action: string; visibility: string }) {
  const runtime = useContext(RuntimeContext)
  const visible = binding(visibility, runtime)
  if (runtime && visibility && (visible === '' || visible === 'false' || visible === '0')) return null
  return <Button type="button" onClick={() => void runtime?.action(action)}>{binding(label, runtime)}</Button>
}
function Container({ children: Children, mode, stateKey }: { children: SlotComponent; mode: string; stateKey?: string }) {
  const runtime = useContext(RuntimeContext)
  if (mode === 'Dialog' || mode === 'Sheet') {
    if (!runtime || runtime.readOnly) return <Card><Children /></Card>
    return <Dialog side={mode === 'Sheet'} open={Boolean(runtime.state[stateKey!])} close={() => runtime.set(stateKey!, false)}><Children /></Dialog>
  }
  return <Card className={mode === 'Grid' ? 'sm:grid-cols-2' : undefined}><Children /></Card>
}

function Tabs({ children: First, secondary: Second, firstLabel, secondLabel, editMode }: {
  children: SlotComponent; secondary: SlotComponent; firstLabel: string; secondLabel: string; editMode?: boolean
}) {
  const [second, select] = useState(false)
  if (editMode) return <Card><strong>{firstLabel}</strong><First /><strong>{secondLabel}</strong><Second /></Card>
  return <Card>
    <div role="tablist" aria-label="Sections" className="flex gap-2"
      onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const next = event.key === 'Home' ? false : event.key === 'End' ? true : !second
        select(next)
        event.currentTarget.querySelectorAll('button')[Number(next)]?.focus()
      }}>
      <Button role="tab" aria-selected={!second} tabIndex={second ? -1 : 0} variant={second ? 'outline' : 'default'} onClick={() => select(false)}>{firstLabel}</Button>
      <Button role="tab" aria-selected={second} tabIndex={second ? 0 : -1} variant={second ? 'default' : 'outline'} onClick={() => select(true)}>{secondLabel}</Button>
    </div>
    <div role="tabpanel" aria-label={second ? secondLabel : firstLabel}>{second ? <Second /> : <First />}</div>
  </Card>
}

function InstalledAuthBlock(props: Parameters<typeof MarketplaceBlock>[0]) {
  const runtime = useContext(RuntimeContext)
  if (!runtime || runtime.readOnly) return <MarketplaceBlock {...props} />
  if (!runtime.user) return null
  return <Card className="simple-auth mx-auto mt-8 max-w-md">
    <h2>You're signed in</h2>
    <p>Signed in as <strong>{runtime.user.name}</strong>.</p>
    <Button variant="outline" onClick={() => void appRequest(`/apps/${encodeURIComponent(runtime.slug)}/auth/sign-out`, 'POST', {}).then(() => location.reload())}>
      Sign out of this app
    </Button>
  </Card>
}

function InstalledFormBlock({ slugId, ...props }: Parameters<typeof MarketplaceBlock>[0] & { slugId: string }) {
  const runtime = useContext(RuntimeContext)
  const url = runtime && `/${encodeURIComponent(runtime.slug)}/${encodeURIComponent(slugId)}`
  return <>
    <MarketplaceBlock {...props} form={url && !runtime.readOnly ? '/public/forms' + url : undefined} />
    {url && <a href={'/forms' + url}>Open public form</a>}
  </>
}

function BlueprintBlock({ blockId, ...props }: Parameters<typeof MarketplaceBlock>[0] & { blockId: string }) {
  const runtime = useContext(RuntimeContext)
  const blueprint = runtime?.blueprint
  return <MarketplaceBlock {...props} inputs={blueprint?.inputs(blockId)}
    onBlueprintEvent={runtime?.readOnly || !blueprint ? undefined : (name, payload) => void blueprint.emit(blockId, name, payload)} />
}

export function appConfig(documents: AppNode[][] = [], marketplace: BlockRelease[] = []): Config {
  const components: Config['components'] = {
    Heading: { fields: { text: text('Text') }, defaultProps: { text: 'Heading' }, render: props => <BoundText text={props.text} heading /> },
    Text: { fields: { text: text('Text or binding') }, defaultProps: { text: 'Text' }, render: props => <BoundText text={props.text} /> },
    Badge: { fields: { text: text('Label') }, defaultProps: { text: 'Status' }, render: ({ text }) => <Badge>{text}</Badge> },
    Header: { fields: { brand: text('Brand'), tagline: text('Tagline'), navigation: { type: 'radio', label: 'Screen links',
      options: [{ label: 'Show', value: 'show' }, { label: 'Hide', value: 'hide' }] } },
      defaultProps: { brand: 'Your brand', tagline: '', navigation: 'show' }, render: ({ brand, tagline, navigation }) =>
        <HeaderBlock brand={brand} tagline={tagline} navigation={navigation} /> },
    Footer: { fields: { brand: text('Brand'), note: text('Footer text'), linkLabel: text('Link label'), linkUrl: text('Link URL (HTTPS or mailto)') },
      defaultProps: { brand: 'Your brand', note: 'Thanks for visiting.', linkLabel: '', linkUrl: '' }, render: ({ brand, note, linkLabel, linkUrl }) =>
        <FooterBlock brand={brand} note={note} linkLabel={linkLabel} linkUrl={linkUrl} /> },
    Navigation: { render: Navigation },
    Button: { fields: { label: text('Label'), action: text('Action ID'), visibility: text('Visibility binding') },
      defaultProps: { label: 'Button', action: '', visibility: '' }, render: ({ label, action, visibility }) => <ActionButton label={label} action={action} visibility={visibility} /> },
    Filter: { fields: { label: text('Label'), stateKey: text('State key'), query: text('Query ID') },
      defaultProps: { label: 'Filter', stateKey: 'status', query: 'tasks' }, render: ({ label, stateKey, query }) => <Filter label={label} stateKey={stateKey} query={query} /> },
    CollectionList: { fields: { query: text('Query ID'), detailPath: text('Details screen'), filterKey: text('Filter state key'), columns: text('Columns, comma separated') },
      defaultProps: { query: 'tasks', detailPath: '/task', filterKey: 'status', columns: 'title,status,assignee' }, render: props => <CollectionList query={props.query} detailPath={props.detailPath} filterKey={props.filterKey ?? 'status'} columns={props.columns ?? 'title,status,assignee'} /> },
    Form: { fields: { collection: text('Collection ID'), action: text('Save action ID'), removeAction: text('Delete action ID'), submitLabel: text('Submit button'), removeLabel: text('Delete button'),
      record: { type: 'radio', label: 'Mode', options: [{ label: 'Create', value: false }, { label: 'Edit', value: true }] } },
      defaultProps: { collection: 'tasks', action: 'create-task', removeAction: '', record: false, submitLabel: 'Save', removeLabel: 'Delete' }, render: ({ collection, action, removeAction, record, submitLabel, removeLabel }) =>
        <RecordForm collection={collection} action={action} removeAction={removeAction} record={record} submitLabel={submitLabel} removeLabel={removeLabel} /> },
  }
  for (const mode of ['Card', 'Stack', 'Grid', 'Dialog', 'Sheet']) {
    components[mode] = { fields: { ...slot, ...(['Dialog', 'Sheet'].includes(mode) ? { stateKey: text('Open state key') } : {}) },
      defaultProps: { children: [], stateKey: 'open' }, render: ({ children, stateKey }) => <Container mode={mode} children={children} stateKey={stateKey} /> }
  }
  const twoSlots = { ...slot, secondary: { type: 'slot' as const } }
  components.Tabs = {
    fields: { ...twoSlots, firstLabel: text('First tab'), secondLabel: text('Second tab') },
    defaultProps: { children: [], secondary: [], firstLabel: 'Overview', secondLabel: 'Details' },
    render: ({ children, secondary, firstLabel, secondLabel, editMode }) =>
      <Tabs children={children} secondary={secondary} firstLabel={firstLabel} secondLabel={secondLabel} editMode={editMode} />
  }
  components.Sidebar = {
    fields: twoSlots, defaultProps: { children: [], secondary: [] },
    render: ({ children: Main, secondary: Side }) => <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_16rem]"><Main /><aside><Side /></aside></div>
  }
  const marketplaceTypes: string[] = []
  const legacyTypes = new Set<string>()
  for (const release of marketplace) {
    const path = releasePath(release)
    for (const block of release.blocks) {
      const type = `market:${path}/${block.id}`
      marketplaceTypes.push(type)
      components[type] = {
        label: block.label,
        fields: Object.fromEntries(Object.entries(block.fields).map(([key, field]) => [key,
          field.type === 'url' && ['src', 'portrait', 'imageUrl'].includes(key) ? {
            type: 'custom', label: field.label,
            render: ({ value, onChange, readOnly }: { value: string; onChange: (value: string) => void; readOnly?: boolean }) =>
              <><label>{field.label}<Input value={value ?? ''} readOnly={readOnly}
                onChange={event => onChange(event.target.value)} /></label>
                {!readOnly && <MediaPicker select={onChange} />}</>
          } : { label: field.label, type: field.type === 'textarea' ? 'textarea' : 'text' }])),
        defaultProps: Object.fromEntries(Object.entries(block.fields).map(([key, field]) => [key, field.default ?? ''])),
        render: props => {
          const common = {
            title: block.label, block: block.id, src: `/marketplace-frame/${path}`,
            editing: Boolean(props.puck?.isEditing ?? props.editMode), values: Object.fromEntries(Object.keys(block.fields)
              .map(key => [key, String(props[key] ?? '')]))
          }
          if (path === simpleAuthRelease) return <InstalledAuthBlock {...common} />
          return release.publicForm
            ? <InstalledFormBlock {...common} slugId={fromPuckKey(props.id)} />
            : block.blueprint ? <BlueprintBlock {...common} blockId={fromPuckKey(props.id)} /> : <MarketplaceBlock {...common} />
        }
      }
      if (path === 'bragbox/essential-blocks/1.0.0') {
        const name = block.id.startsWith('core-') ? block.id.replace('core-', 'core/') : {
          'announcement-bar': 'announcement/bar', 'call-to-action-banner': 'call-to-action/banner',
          'business-hours-schedule': 'business-hours/schedule', 'feature-cards-grid': 'feature-cards/grid',
          'testimonial-quote': 'testimonial/quote', 'r2-content-panel-panel': 'r2-content-panel/panel'
        }[block.id]
        if (name) {
          const alias = `cms:1:${name}`
          components[alias] = components[type]
          legacyTypes.add(alias)
        }
      }
      if (path === 'bragbox/design-blocks/1.0.0') {
        const legacyType = {
          designhero: 'DesignHero', designfeatures: 'DesignFeatures', designmetrics: 'DesignMetrics',
          designfaq: 'DesignFaq', designcalltoaction: 'DesignCallToAction'
        }[block.id]
        if (legacyType) {
          components[legacyType] = components[type]
          legacyTypes.add(legacyType)
        }
      }
    }
  }
  function preserve(nodes: AppNode[]) {
    for (const node of nodes) {
      if (!Object.hasOwn(components, node.type)) components[node.type] = {
        label: 'Unavailable component',
        fields: node.slots?.secondary ? twoSlots : node.slots ? slot : {},
        render: ({ children: Children, secondary: Secondary }) => <Card>Unavailable component{Children && <Children />}{Secondary && <Secondary />}</Card>
      }
      if (node.slots) preserve([...node.slots.children, ...(node.slots.secondary ?? [])])
    }
  }
  for (const nodes of documents) preserve(nodes)
  return { components: Object.fromEntries(Object.entries(components).map(([type, config]) => [toPuckKey(type), config])), categories: {
    ...(marketplaceTypes.length ? { marketplace: { title: 'Marketplace blocks', components: marketplaceTypes.map(toPuckKey), defaultExpanded: true } } : {}),
    compatibility: { components: [...legacyTypes].map(toPuckKey), visible: false }
  } }
}
