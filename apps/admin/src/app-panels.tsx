import { useState, type FormEvent } from 'react'
import type { AppAction, Application, Collection, Scalar } from '../../../packages/sdk/src/application'
import { Button, Card, Input } from './app-ui'

const keyPattern = '[a-z][a-z0-9_-]{0,59}'
const kinds = ['setState', 'navigate', 'openDialog', 'closeDialog', 'runQuery', 'validateForm', 'createRecord', 'updateRecord', 'deleteRecord', 'showToast', 'plugin'] as const

export function StatePanel({ state, apply }: { state: Application['state']; apply: (value: Application['state']) => void }) {
  const [error, setError] = useState('')
  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const key = String(data.get('key')).trim().toLowerCase()
    if (!new RegExp('^' + keyPattern + '$').test(key)) {
      setError('Use up to 60 letters, digits, hyphens, or underscores. Start with a letter.')
      return
    }
    if (state.some(item => item.key === key)) {
      setError(`A state variable named "${key}" already exists.`)
      return
    }
    const raw = String(data.get('initial'))
    const type = data.get('type')
    const initial: Scalar = type === 'number' ? Number(raw) : type === 'boolean' ? raw === 'true' : raw
    if (typeof initial === 'number' && !Number.isFinite(initial)) {
      setError('Enter a valid initial number.')
      return
    }
    setError('')
    apply([...state, { key, initial, scope: data.get('scope') as Application['state'][number]['scope'] }])
    event.currentTarget.reset()
  }
  return <Card><h3>State</h3>
    {state.map(variable => <div key={variable.key} className="flex items-center justify-between gap-2">
      <span>{variable.key} · {variable.scope} · {String(variable.initial)}</span>
      <Button type="button" variant="outline" onClick={() => apply(state.filter(item => item.key !== variable.key))}>Remove</Button>
    </div>)}
    <form className="grid gap-2" onSubmit={add}>
      <label>Variable key<Input name="key" autoCapitalize="none" spellCheck={false} required /></label>
      {error && <p role="alert">{error}</p>}
      <label>Storage<select name="scope"><option value="screen">Screen</option><option value="session">App session</option><option value="url">URL</option></select></label>
      <label>Type<select name="type"><option value="text">Text</option><option value="number">Number</option><option value="boolean">Boolean</option></select></label>
      <label>Initial value<Input name="initial" /></label><Button>Add state variable</Button>
    </form>
  </Card>
}

export function DataPanel({ document, apply }: { document: Application; apply: (document: Application) => void }) {
  const [active, setActive] = useState(document.collections[0]?.id ?? '')
  const collection = document.collections.find(item => item.id === active)
  const patchCollection = (value: Collection) => apply({ ...document, collections: document.collections.map(item => item.id === value.id ? value : item) })
  return <Card><h3>Data</h3>
    <form className="grid gap-2" onSubmit={e => {
      e.preventDefault()
      const data = new FormData(e.currentTarget)
      const id = String(data.get('id'))
      if (document.collections.some(collection => collection.id === id)) return
      const next: Collection = { id, label: String(data.get('label')), fields: [
        { name: 'title', label: 'Title', type: 'text', required: true, options: [] }
      ] }
      apply({ ...document, collections: [...document.collections, next] })
      setActive(id)
      e.currentTarget.reset()
    }}>
      <label>Collection ID<Input name="id" pattern={keyPattern} required /></label>
      <label>Collection label<Input name="label" maxLength={80} required /></label>
      <Button>Create collection</Button>
    </form>
    {document.collections.length > 0 && <label>Collection<select value={active} onChange={e => setActive(e.target.value)}>
      {document.collections.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select></label>}
    {collection && <>
      <ul>{collection.fields.map(field => <li key={field.name}>{field.label} · {field.type}</li>)}</ul>
      <form className="grid gap-2" key={collection.id} onSubmit={e => {
        e.preventDefault()
        const data = new FormData(e.currentTarget)
        const name = String(data.get('name'))
        const type = data.get('type') as Collection['fields'][number]['type']
        const options = String(data.get('options')).split(',').map(option => option.trim()).filter(Boolean)
        if (collection.fields.some(field => field.name === name) || (type === 'select' && !options.length)) return
        patchCollection({ ...collection, fields: [...collection.fields, { name, type, options, label: String(data.get('label')), required: data.has('required') }] })
        e.currentTarget.reset()
      }}>
        <label>Field key<Input name="name" pattern={keyPattern} required /></label>
        <label>Field label<Input name="label" maxLength={80} required /></label>
        <label>Field type<select name="type">{['text', 'number', 'boolean', 'date', 'user', 'select'].map(type => <option key={type}>{type}</option>)}</select></label>
        <label>Options for select<Input name="options" placeholder="Open, Done" /></label>
        <label className="check"><input type="checkbox" name="required" /> Required</label>
        <Button variant="outline">Add field</Button>
      </form>
      <form className="grid gap-2" key={collection.id + '-query'} onSubmit={e => {
        e.preventDefault()
        const data = new FormData(e.currentTarget)
        const id = String(data.get('id'))
        const filter = String(data.get('filter'))
        const sort = String(data.get('sort'))
        apply({ ...document, queries: { ...document.queries, [id]: { collection: collection.id, filter: filter || undefined, sort: sort || undefined, descending: data.has('descending') } } })
        e.currentTarget.reset()
      }}>
        <label>Query ID<Input name="id" pattern={keyPattern} required /></label>
        <label>Filter field<select name="filter"><option value="">None</option>{collection.fields.map(field => <option key={field.name} value={field.name}>{field.label}</option>)}</select></label>
        <label>Sort field<select name="sort"><option value="">Default</option>{collection.fields.map(field => <option key={field.name} value={field.name}>{field.label}</option>)}</select></label>
        <label className="check"><input type="checkbox" name="descending" /> Descending</label>
        <Button variant="outline">Save query</Button>
      </form>
      <ul>{Object.entries(document.queries).filter(([, query]) => query.collection === collection.id).map(([id]) => <li key={id}>{id}</li>)}</ul>
    </>}
  </Card>
}

export function ActionsPanel({ document, apply }: { document: Application; apply: (value: Application['actions']) => void }) {
  const [id, setId] = useState(Object.keys(document.actions)[0] ?? '')
  const [kind, setKind] = useState<(typeof kinds)[number]>('setState')
  const [error, setError] = useState('')
  const flow = Object.hasOwn(document.actions, id) ? document.actions[id] : undefined
  function append(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const data = new FormData(event.currentTarget)
    const parameter = String(data.get('parameter') ?? '')
    const secondary = String(data.get('secondary') ?? '')
    try {
      let step: AppAction
      switch (kind) {
        case 'navigate': step = { kind, path: parameter }; break
        case 'setState': step = { kind, key: parameter, value: JSON.parse(secondary) as Scalar }; break
        case 'openDialog': case 'closeDialog': step = { kind, key: parameter }; break
        case 'runQuery': step = { kind, query: parameter }; break
        case 'showToast': step = { kind, message: parameter }; break
        case 'validateForm': step = { kind }; break
        case 'plugin': step = { kind, plugin: parameter, operation: secondary }; break
        default: step = { kind, collection: parameter }
      }
      apply({ ...document.actions, [id]: { ...flow, steps: [...(flow?.steps ?? []), step] } })
    } catch (error) { setError((error as Error).message) }
  }
  return <Card><h3>Actions</h3>
    <label>Action ID<Input list="app-action-ids" pattern={keyPattern} value={id} onChange={event => setId(event.target.value)} /></label>
    <datalist id="app-action-ids">{Object.keys(document.actions).map(value => <option key={value} value={value} />)}</datalist>
    <ol>{flow?.steps.map((step, index) => <li key={index}>
      {step.kind} {Object.values(step).slice(1).map(String).join(' · ')}
      {flow.steps.length > 1 && <Button type="button" variant="outline" onClick={() => apply({
        ...document.actions, [id]: { ...flow, steps: flow.steps.filter((_, offset) => offset !== index) }
      })}>Remove step {index + 1}</Button>}
    </li>)}</ol>
    {flow && <div className="grid gap-2">{(['onSuccess', 'onError'] as const).map(branch => <label key={branch}>
      {branch === 'onSuccess' ? 'On success' : 'On error'}<select value={flow[branch] ?? ''} onChange={e =>
        apply({ ...document.actions, [id]: { ...flow, [branch]: e.target.value || undefined } })}>
        <option value="">None</option>{Object.keys(document.actions).filter(key => key !== id).map(key => <option key={key}>{key}</option>)}
      </select></label>)}</div>}
    <form className="grid gap-2" onSubmit={append}>
      <label>Operation<select value={kind} onChange={event => setKind(event.target.value as typeof kind)}>{kinds.map(value => <option key={value}>{value}</option>)}</select></label>
      {kind !== 'validateForm' && <label>Target or message<Input name="parameter" required /></label>}
      {kind === 'setState' && <label>Value (JSON)<Input name="secondary" placeholder="true" required /></label>}
      {kind === 'plugin' && <label>Plugin operation ID<Input name="secondary" required /></label>}
      <Button disabled={!id.match(/^[a-z][a-z0-9_-]{0,59}$/)}>Add action step</Button>
    </form>
    {error && <p role="alert">{error}</p>}
  </Card>
}
