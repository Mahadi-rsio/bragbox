import { lazy, Suspense } from 'react'
import { Component, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { ArrowDown, ArrowLeft, ArrowUp, ArrowUpRight, Blocks, Check, Database, FileText, GripVertical, LayoutDashboard, LogOut, Plug, Plus, Settings, Trash2 } from 'lucide-react'
import { MediaPicker } from "./MediaPicker"
import { Layout, availableBlocks, makeBlock, RenderBlock, type Block, type BlockDocument, type RemotePackage } from '../../../packages/sdk/src/index'
import type { Content } from '../../../packages/database/src/index'
import './studio.css'

type Site = { name: string; description: string; theme: string }
type Entry = Pick<Content, 'id' | 'title' | 'kind' | 'slug' | 'updated' | 'liveSlug'>
type Dashboard = { entries: Entry[]; site: Site; activePlugins: string[]; remotePackages: RemotePackage[] }
type Snapshot = Pick<Content, 'version' | 'title' | 'slug' | 'blocks' | 'updated'>

async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch('/api/' + path, {
    method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw new Error(data.error ?? data.message ?? `Request failed (${response.status}).`)
  }
  return response.json()
}

function Brand() { return <div className="brand"><span className="logo"><Blocks size={21} /></span><span>NovaCMS <small>STUDIO</small></span></div> }
function EntryGate({ setup, done }: { setup: boolean; done: () => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    setError('')
    try {
      if (setup && !ready) {
        await api('install', 'POST', { ...data, demo: data.demo === 'on' })
        setReady(true)
      } else {
        await api('auth/sign-in/email', 'POST', data)
        done()
      }
    } catch (e) { setError(String((e as Error).message)) }
    finally { setBusy(false) }
  }
  return <div className="gate"><section className="gate-aside"><Brand /><div><div className="gate-mark"><Blocks size={76} strokeWidth={1} /></div>
    <h1>A space to<br />build your site.</h1><p>Design pages, shape your stories, and publish on your own terms.</p></div>
    {(!setup || ready) && <a href="/">View website <ArrowUpRight size={15} /></a>}</section>
    <main className="gate-main"><form onSubmit={submit} key={String(ready)}><h2>{setup && !ready ? 'Set up your website' : 'Sign in to Studio'}</h2>
    <p>{setup && !ready ? 'Your database is ready. Choose a theme and create your administrator account.' : ready ? 'Your website is ready. Sign in with your new account.' : 'Enter your administrator credentials to continue.'}</p>
    {setup && !ready && <><label>Setup key<input name="token" type="password" autoComplete="off" required /></label>
      <label>Website name<input name="name" placeholder="My website" maxLength={120} required /></label>
      <label>Description<textarea name="description" maxLength={500} rows={2} /></label>
      <label>Theme<select name="theme"><option value="default">Default · Business</option><option value="minimal">Minimal · Editorial</option></select></label>
      <label className="check"><input type="checkbox" name="demo" defaultChecked /> Import a starter homepage</label></>}
    <label>Email<input name="email" type="email" autoComplete="username" required /></label>
    <label>Password<input name="password" type="password" autoComplete={setup && !ready ? 'new-password' : 'current-password'} minLength={setup && !ready ? 12 : undefined} required /></label>
    {error && <p role="alert" className="error">{error}</p>}
    <button className="primary wide" disabled={busy}>{busy ? 'Please wait…' : setup && !ready ? 'Create website' : 'Sign in'}</button>
    </form></main></div>
}

type Plugin = { id: string; name: string; version: string; description: string; block: string; installed: boolean; active: boolean; requiresPostgres?: boolean; source?: string; server?: boolean }
type Submission = { id: string; name?: string; email?: string; message?: string; rating?: number; receivedAt: string }
type PluginAction = 'install' | 'enable' | 'disable' | 'uninstall'

function PluginStore({ refresh }: { refresh: () => Promise<void> }) {
  const [plugins, setPlugins] = useState<Plugin[]>([])
  const [inbox, setInbox] = useState<{ plugin: Plugin; submissions: Submission[] } | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  async function load() { setPlugins(await api<Plugin[]>('admin/plugins')) }
  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await action() } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  useEffect(() => { void run(load) }, [])
  function apply(plugin: Plugin, action: PluginAction) {
    if ((action === 'disable' || action === 'uninstall') && !confirm('Hide this plugin’s blocks from the published site? Saved block values will be available when you enable it again.')) return
    void run(async () => {
      await api('admin/plugins/' + plugin.id, 'PUT', { action })
      if (inbox?.plugin.id === plugin.id) setInbox(null)
      await Promise.all([load(), refresh()])
    })
  }
  const shown = plugins.filter(plugin => `${plugin.name} ${plugin.description}`.toLowerCase().includes(search.toLowerCase()))
  return <section>
    <input className="plugin-search" aria-label="Search plugins" placeholder="Search plugins…" value={search} onChange={e => setSearch(e.target.value)} />
    {error && <p className="error" role="alert">{error} <button onClick={() => void run(load)}>Retry</button></p>}
    <div className="plugin-grid">{shown.map(plugin => <article className="card extension-card" key={plugin.id}>
      <div className="plugin-heading"><Plug size={21} /><span className={`badge ${plugin.active ? 'live' : ''}`}>{plugin.active ? 'Active' : plugin.installed ? 'Disabled' : 'Available'}</span></div>
      <h2>{plugin.name}</h2><p>{plugin.description}</p><small>Version {plugin.version}{plugin.source && ` · ${plugin.source}`} · {plugin.block} block{plugin.requiresPostgres && ' · Requires PostgreSQL'}</small>
      <div className="actions">
        {plugin.installed ? <><button disabled={busy} onClick={() => apply(plugin, plugin.active ? 'disable' : 'enable')}>{plugin.active ? 'Disable' : 'Enable'}</button>
          <button disabled={busy} onClick={() => apply(plugin, 'uninstall')}>Uninstall</button>
          {plugin.active && plugin.requiresPostgres && <button disabled={busy} onClick={() => void run(async () => {
            const submissions = await api<Submission[]>(`admin/${plugin.server ? 'extensions/' : ''}${plugin.id}/inbox`)
            setInbox({ plugin, submissions })
          })}>{plugin.id === 'newsletter-signup' ? 'View subscribers' : 'Open inbox'}</button>}</>
          : <button className="primary" disabled={busy} onClick={() => apply(plugin, 'install')}>Install</button>}
      </div>
    </article>)}</div>
    {inbox && <section className="card extension-card contact-inbox">
      <div className="plugin-heading"><h2>{inbox.plugin.id === 'newsletter-signup' ? 'Newsletter subscribers' : `${inbox.plugin.name} inbox`}</h2><button onClick={() => setInbox(null)}>Close inbox</button></div>
      {inbox.submissions.length === 0 ? <p>No submissions yet.</p> : inbox.submissions.map(message => <article key={message.id}>
        <h3>{message.name ?? (message.rating ? `Rating ${message.rating} of 5` : message.email)}</h3>
        <small>{message.name && message.email && `${message.email} · `}{new Date(message.receivedAt).toLocaleString()}</small>
        {message.message && <p>{message.message}</p>}
      </article>)}
    </section>}
    {busy && !plugins.length && <p role="status">Loading plugins…</p>}
    {!busy && !error && !shown.length && <p>No plugins match your search.</p>}
  </section>
}

function DatabaseConnector() {
  const [configured, setConfigured] = useState<boolean>()
  const [url, setUrl] = useState('')
  const [result, setResult] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function load() {
    try { setConfigured((await api<{ configured: boolean }>('admin/plugin-connection')).configured) }
    catch (error) { setError((error as Error).message) }
  }
  useEffect(() => { void load() }, [])
  async function connect(save: boolean) {
    setBusy(true)
    setResult('')
    setError('')
    try {
      if (save) {
        await api('admin/plugin-connection', 'PUT', { url })
        setConfigured(true)
        setUrl('')
        setResult('PostgreSQL connection saved.')
      } else {
        await api('admin/plugin-connection/test', 'POST', configured ? {} : { url })
        setResult('PostgreSQL connection verified.')
      }
    } catch (error) { setError((error as Error).message) }
    finally { setBusy(false) }
  }
  return <form className="card extension-card database-card" onSubmit={e => { e.preventDefault(); void connect(true) }}>
    <Database size={22} /><h2>PostgreSQL plugin database</h2>
    <p>Connect a PostgreSQL database for plugins such as Contact Form. Studio stores the URL encrypted on the server.</p>
    {configured === undefined ? (error ? <button type="button" onClick={() => { setError(''); void load() }}>Retry</button> : <p role="status">Loading connection…</p>) : <>
      {configured ? <p>Connection saved. Test it here or install Contact Form from the Plugin Store.</p> :
        <label>PostgreSQL connection URL<input type="password" name="connection-url" autoComplete="off" spellCheck={false} required
          maxLength={2048} placeholder="postgresql://user:password@host:5432/database" value={url} onChange={e => setUrl(e.target.value)} /></label>}
      <div className="actions"><button type="button" onClick={() => void connect(false)} disabled={busy || (!configured && !url.trim())}>Test connection</button>
        {!configured && <button className="primary" disabled={busy || !url.trim()}>Save connection</button>}</div>
    </>}
    {result && <p role="status">{result}</p>}
    {error && <p role="alert" className="error">{error}</p>}
  </form>
}

function SortableBlock({ block, label, selected, choose }: { block: Block; label: string; selected: boolean; choose: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: block.id })
  return <div ref={setNodeRef} className={`tree-row ${selected ? 'selected' : ''}`} style={{ transform: transform ? `translate3d(${transform.x}px,${transform.y}px,0)` : undefined, transition }}>
    <button className="drag" aria-label="Reorder block" {...attributes} {...listeners}><GripVertical size={16} /></button>
    <button onClick={choose}>{label}</button>
  </div>
}

function Builder({ initial, site, activePlugins, remotePackages, back }: { initial: Content; site: Site; activePlugins: string[]; remotePackages: RemotePackage[]; back: () => void }) {
  const [draft, update] = useState({ title: initial.title, slug: initial.slug, document: JSON.parse(initial.blocks) as BlockDocument })
  type Draft = typeof draft
  const [past, setPast] = useState<Draft[]>([])
  const [future, setFuture] = useState<Draft[]>([])
  const attempted = useRef<Draft | null>(null)
  function setDraft(value: Draft | ((previous: Draft) => Draft)) {
    setPast([...past.slice(-49), draft])
    setFuture([])
    update(typeof value === 'function' ? value(draft) : value)
    setStatus('')
  }
  function step(redo: boolean) {
    const next = (redo ? future : past).at(-1)
    if (!next) return
    setPast(redo ? [...past, draft] : past.slice(0, -1))
    setFuture(redo ? future.slice(0, -1) : [...future, draft])
    update(next)
    setStatus('')
    if (!next.document.blocks.some(block => block.id === selected)) setSelected('')
  }
  const layout = draft.document.layout
  function setLayout(value: BlockDocument['layout']) {
    setDraft({ ...draft, document: { ...draft.document, layout: value } })
  }
  const [version, setVersion] = useState(initial.version)
  const [liveSlug, setLiveSlug] = useState(initial.liveSlug)
  const [saved, setSaved] = useState(JSON.stringify(draft))
  const [selected, setSelected] = useState('')
  const editorRef = useRef<HTMLFieldSetElement>(null)
  const definitions = availableBlocks(activePlugins, remotePackages)
  const blockLabel = (block: Block) => definitions.find(entry => entry.name === block.type)?.label ?? block.type
  function choose(id: string) {
    setSelected(id)
    if (id) requestAnimationFrame(() => editorRef.current?.querySelector<HTMLElement>('input,textarea')?.focus())
  }
  const [viewport, setViewport] = useState('desktop')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState<Snapshot[] | null>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  const blocks = draft.document.blocks
  const current = blocks.find(block => block.id === selected)
  const definition = definitions.find(block => block.name === current?.type && block.version === current.version)
  const dirty = saved !== JSON.stringify(draft)
  useEffect(() => {
    if (!dirty) return
    const prevent = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', prevent)
    return () => window.removeEventListener('beforeunload', prevent)
  }, [dirty])
  useEffect(() => {
    if (!dirty || busy || attempted.current === draft) return
    const timer = window.setTimeout(() => void save('save'), 1800)
    return () => window.clearTimeout(timer)
  }, [dirty, busy, draft, version])
  function replace(next: Block[]) { setDraft(value => ({ ...value, document: { ...value.document, blocks: next } })) }
  function append(type: string) { const block = makeBlock(type, definitions); replace([...blocks, block]); choose(block.id) }
  function move(delta: number) {
    const index = blocks.findIndex(block => block.id === selected)
    if (index >= 0 && index + delta >= 0 && index + delta < blocks.length) replace(arrayMove(blocks, index, index + delta))
  }
  async function save(action: 'save' | 'publish' | 'unpublish') {
    attempted.current = draft
    setBusy(true)
    setStatus('Saving…')
    try {
      const result = await api<{ version: number; liveSlug?: string | null }>(`admin/content/${initial.id}`, 'PUT', { ...draft, version, action })
      setVersion(result.version)
      setSaved(JSON.stringify(draft))
      if (result.liveSlug !== undefined) setLiveSlug(result.liveSlug)
      setStatus(action === 'publish' ? 'Published' : action === 'unpublish' ? 'Unpublished' : 'Draft saved')
      setHistory(null)
    } catch (e) { setStatus((e as Error).message) }
    finally { setBusy(false) }
  }
  async function showHistory() {
    try { setHistory(await api<Snapshot[]>(`admin/content/${initial.id}/revisions`)) }
    catch (e) { setStatus((e as Error).message) }
  }
  async function remove() {
    if (!confirm('Permanently delete this entry, including its revisions?')) return
    setBusy(true)
    try { await api(`admin/content/${initial.id}`, 'DELETE', { version }); back() }
    catch (e) { setStatus((e as Error).message); setBusy(false) }
  }
  return <div className="builder" onKeyDown={e => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'z' && !(e.target as HTMLElement).matches('input[type=search]')) {
      e.preventDefault()
      step(e.shiftKey)
    }
  }}><header className="toolbar"><button disabled={busy} onClick={() => { if (!dirty || confirm('Discard unsaved changes?')) back() }}><ArrowLeft size={16} /> Studio</button>
    <strong>{draft.title || 'Untitled'}</strong><span role="status">{dirty && attempted.current !== draft ? 'Unsaved changes' : status || (dirty ? 'Unsaved changes' : liveSlug ? 'Published' : 'Draft')}</span>
    {liveSlug && <a href={initial.kind === 'post' ? `/blog/${liveSlug}` : liveSlug === 'home' ? '/' : `/${liveSlug}`} target="_blank" rel="noreferrer">Live page <ArrowUpRight size={14} /></a>}
    <button disabled={!past.length} onClick={() => step(false)}>Undo</button>
    <button disabled={!future.length} onClick={() => step(true)}>Redo</button>
    <button disabled={busy} onClick={() => void save('save')}>Save draft</button><button disabled={busy} className="primary" onClick={() => void save('publish')}>Publish</button></header>
    <div className="builder-body"><aside className="panel"><h2>Structure</h2>
      <DndContext sensors={sensors} onDragEnd={({ active, over }) => {
        if (over && active.id !== over.id) replace(arrayMove(blocks, blocks.findIndex(block => block.id === active.id), blocks.findIndex(block => block.id === over.id)))
      }}><SortableContext items={blocks.map(block => block.id)} strategy={verticalListSortingStrategy}>
        {blocks.map(block => <SortableBlock key={block.id} block={block} label={blockLabel(block)} selected={selected === block.id} choose={() => choose(block.id)} />)}
      </SortableContext></DndContext>
      <h2>Add a block</h2><div className="palette">{definitions.map(block => <button key={block.name} onClick={() => append(block.name)}><Plus size={14} /> {block.label}</button>)}</div>
    </aside><main className="stage"><div className="viewport" aria-label="Preview width">{['desktop', 'tablet', 'mobile'].map(size =>
      <button key={size} aria-pressed={viewport === size} onClick={() => setViewport(size)}>{size}</button>)}</div>
      <div className={`canvas site ${site.theme} ${viewport}`}><header><span>{site.name}</span></header><main>
        {!blocks.some(block => block.type === 'core/hero') && <h1>{draft.title}</h1>}
        <Layout document={draft.document}>{blocks.map(block => <div key={block.id} className={`canvas-block ${block.wide ? "wide" : ""} ${selected === block.id ? 'selected' : ''}`}>
          <button className="select-block" aria-expanded={selected === block.id} onClick={() => choose(selected === block.id ? '' : block.id)}>Edit {blockLabel(block)}</button>
          <div className="block-preview" inert><RenderBlock block={block} editor definitions={definitions} /></div>
          {selected === block.id && <fieldset ref={editorRef} className="inline-fields">
            <legend>{blockLabel(block)} settings</legend>
            {Object.keys(definition?.fields ?? {}).length === 0 && <p>{definition ? 'This block has no editable values.' : 'Enable the plugin to edit the saved values.'}</p>}
            {Object.entries(definition?.fields ?? {}).map(([key, field]) => {
              const value = block.props[key] ?? field.default ?? ''
              function change(next: string) {
                setStatus('')
                setDraft(draft => ({ ...draft, document: { ...draft.document, blocks: draft.document.blocks.map(item =>
                  item.id === block.id ? { ...item, props: { ...item.props, [key]: next } } : item) } }))
              }
              return <div key={key}><label><span>{field.label}</span>{field.type === 'textarea'
                ? <textarea value={value} onChange={e => change(e.target.value)} rows={3} maxLength={8000} />
                : <input value={value} onChange={e => change(e.target.value)} maxLength={8000} />}</label>
                {field.type === 'url' && (key === 'src' || key === 'portrait') && <MediaPicker select={change} />}
              </div>
            })}
          </fieldset>}
        </div>)}</Layout>
        {!blocks.length && <p className="muted">Add a block to start building this page.</p>}
      </main><footer>{site.name}</footer></div></main>
    <aside className="panel properties"><h2>{definition?.label ?? 'Entry settings'}</h2>
      {current && <><div className="actions"><button aria-label="Move up" onClick={() => move(-1)}><ArrowUp size={16} /></button><button aria-label="Move down" onClick={() => move(1)}><ArrowDown size={16} /></button>
      <button onClick={() => { const copy = { ...current, id: crypto.randomUUID() }; replace([...blocks, copy]); choose(copy.id) }}>Duplicate</button>
      <button aria-label="Delete block" onClick={() => { replace(blocks.filter(block => block.id !== selected)); choose('') }}><Trash2 size={16} /></button></div><hr /></>}
      <label>Page layout<select value={layout?.columns ?? 0} onChange={e => {
        const columns = Number(e.target.value)
        setLayout(columns ? { columns, gap: layout?.gap ?? 24 } : undefined)
      }}><option value={0}>Original flow</option>{[1,2,3,4].map(n => <option key={n} value={n}>{n} column{n > 1 ? 's' : ''}</option>)}</select></label>
      {layout && <label>Grid gap · {layout.gap}px<input type="range" min="0" max="80" step="4" value={layout.gap}
        onChange={e => setLayout({ ...layout, gap: Number(e.target.value) })} /></label>}
      {layout && current && <label><input type="checkbox" checked={!!current.wide}
        onChange={e => replace(blocks.map(block => block === current ? { ...block, wide: e.target.checked } : block))} /> Span all columns</label>}
      <label>Entry title<input value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
      <label>Slug<input value={draft.slug} onChange={e => setDraft({ ...draft, slug: e.target.value })} /></label>
      <div className="actions"><button onClick={() => void showHistory()}>Revisions</button>{liveSlug && <button disabled={busy} onClick={() => void save('unpublish')}>Unpublish</button>}</div>
      {history && <div className="revisions">{history.length === 0 && <p>No saved revisions yet.</p>}{history.map(item => <button key={item.version} onClick={() => {
        setDraft({ title: item.title, slug: item.slug, document: JSON.parse(item.blocks) }); choose(''); setHistory(null); setStatus('Revision loaded into draft')
      }}>Restore v{item.version} · {new Date(item.updated).toLocaleDateString()}</button>)}</div>}
      <button className="danger" disabled={busy} onClick={() => void remove()}><Trash2 size={15} /> Delete entry</button>
    </aside></div>
  </div>
}

const ApplicationWorkspace = lazy(() => import('./app-workspace'))
const ApplicationRuntime = lazy(() => import('./application-runtime'))

function Studio({ data, refresh, logout }: { data: Dashboard; refresh: () => Promise<void>; logout: () => Promise<void> }) {
  const [tab, setTab] = useState('Dashboard')
  const [entry, setEntry] = useState<Content>()
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [dark, setDark] = useState(() => localStorage.getItem('nova-dark') === '1')
  useEffect(() => { document.documentElement.dataset.mode = dark ? 'dark' : 'light'; localStorage.setItem('nova-dark', dark ? '1' : '0') }, [dark])
  const { entries, site } = data
  const pages = entries.filter(item => item.kind === 'page' && item.liveSlug)
  const posts = entries.filter(item => item.kind === 'post' && item.liveSlug)
  const drafts = entries.filter(item => !item.liveSlug)
  const shown = entries.filter(item => (tab !== 'Pages' || item.kind === 'page') && (tab !== 'Posts' || item.kind === 'post') && `${item.title} ${item.slug}`.toLowerCase().includes(search.toLowerCase()))
  async function run(action: () => Promise<void>) {
    setError('')
    setBusy(true)
    try { await action() } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  if (entry) return <Builder initial={entry} site={site} activePlugins={data.activePlugins} remotePackages={data.remotePackages} back={() => { setEntry(undefined); void run(refresh) }} />
  const nav = [{ label: 'Dashboard', icon: LayoutDashboard }, { label: 'Apps', icon: LayoutDashboard }, { label: 'Pages', icon: FileText }, { label: 'Posts', icon: FileText }, { label: 'Plugin Store', icon: Plug }, { label: 'Database', icon: Database }, { label: 'Settings', icon: Settings }]
  const contentTab = ['Dashboard', 'Pages', 'Posts'].includes(tab)
  return <div className="shell"><aside className="sidebar"><Brand /><div className="site-switch"><span>{site.name[0]?.toUpperCase()}</span><div>{site.name}<small>Website workspace</small></div></div>
    <nav>{nav.map(({ label, icon: Icon }) => <button aria-current={tab === label ? 'page' : undefined} key={label} onClick={() => { setTab(label); setCreating(false); setSearch(''); setError('') }}><Icon size={17} />{label}</button>)}</nav>
    <div className="sidebar-footer"><button onClick={() => setDark(!dark)}>{dark ? 'Light mode' : 'Dark mode'}</button><button disabled={busy} onClick={() => void run(logout)}><LogOut size={16} /> Sign out</button></div></aside>
    <main className="workspace"><header className="workspace-top"><span>Workspace <span className="muted">/</span> {tab}</span><a href="/" target="_blank" rel="noreferrer">Visit site <ArrowUpRight size={16} /></a></header>
    <div className="workspace-inner"><div className="page-heading"><div><h1>{tab === 'Dashboard' ? 'Overview' : tab}</h1><p>{tab === 'Dashboard' ? 'See what’s published and pick up where you left off.' : tab === 'Settings' ? 'Manage your website identity and appearance.' : tab === 'Plugin Store' ? 'Install and manage bundled extensions.' : tab === 'Database' ? 'Manage the PostgreSQL connection used by plugins.' : `Manage and publish your ${tab.toLowerCase()}.`}</p></div>
    {contentTab && <button className="primary" onClick={() => setCreating(!creating)}><Plus size={17} /> New content</button>}</div>
    {error && <p className="error" role="alert">{error}</p>}
    {tab === 'Apps' ? <Suspense fallback={<p>Loading Apps…</p>}><ApplicationWorkspace activePlugins={data.activePlugins} remotePackages={data.remotePackages} /></Suspense> : tab === 'Plugin Store' ? <PluginStore refresh={refresh} /> : tab === 'Database' ? <DatabaseConnector /> : tab === 'Settings' ? <form className="card settings" onSubmit={e => {
      e.preventDefault(); const input = Object.fromEntries(new FormData(e.currentTarget))
      void run(async () => { await api('admin/site', 'PUT', input); await refresh() })
    }}><label>Website name<input name="name" required defaultValue={site.name} /></label><label>Description<textarea name="description" defaultValue={site.description} /></label>
    <label>Theme<select name="theme" defaultValue={site.theme}><option value="default">Default · Business</option><option value="minimal">Minimal · Editorial</option></select></label><button className="primary" disabled={busy}><Check size={16} /> Save settings</button></form> : <>
    {tab === 'Dashboard' && <div className="metrics">{[['Published pages', pages.length], ['Published posts', posts.length], ['Unpublished entries', drafts.length]].map(([label, value]) =>
      <article className="card metric" key={label}><FileText size={19} /><p>{label}</p><strong>{value}</strong></article>)}</div>}
    {creating && <form className="card create" onSubmit={e => {
      e.preventDefault(); const input = Object.fromEntries(new FormData(e.currentTarget))
      void run(async () => { setEntry(await api<Content>('admin/content', 'POST', input)); setCreating(false) })
    }}><label>Title<input name="title" maxLength={180} required autoFocus /></label>
    <label>Type<select name="kind" defaultValue={tab === 'Posts' ? 'post' : 'page'}><option value="page">Page</option><option value="post">Post</option></select></label>
    <button className="primary" disabled={busy}>Create draft</button></form>}
    <section className="card content-list"><div className="list-header"><h2>{tab === 'Dashboard' ? 'Recent content' : `All ${tab.toLowerCase()}`}</h2>
      <input aria-label="Search content" placeholder="Search content…" value={search} onChange={e => setSearch(e.target.value)} /></div>
      {shown.length ? <ul>{shown.map(item => <li key={item.id}><button onClick={() => void run(async () => setEntry(await api<Content>(`admin/content/${item.id}`)))}>
        <span className="entry-icon"><FileText size={17} /></span><span className="entry-title"><strong>{item.title}</strong><small>{item.kind} · {new Date(item.updated).toLocaleDateString()}</small></span>
        <span className={`badge ${item.liveSlug ? 'live' : ''}`}>{item.liveSlug ? 'Published' : 'Draft'}</span><ArrowUpRight size={16} /></button></li>)}</ul> :
        <div className="empty"><FileText size={27} /><p>{search ? 'No content matches your search.' : 'No content yet. Create a page or post to get started.'}</p></div>}
    </section></>}
    </div></main></div>
}

function App() {
  const [state, setState] = useState<'loading' | 'setup' | 'login' | 'ready' | 'error'>('loading')
  const [data, setData] = useState<Dashboard>()
  async function refresh() { setData(await api<Dashboard>('admin/dashboard')) }
  async function check() {
    try {
      const status = await api<{ installed: boolean }>('status')
      if (!status.installed) { setState('setup'); return }
      const session = await api<unknown>('auth/get-session')
      if (!session) { setState('login'); return }
      await refresh()
      setState('ready')
    } catch { setState('error') }
  }
  useEffect(() => { void check() }, [])
  if (state === 'ready' && data) return <Studio data={data} refresh={refresh} logout={async () => { await api('auth/sign-out', 'POST', {}); setState('login') }} />
  if (state === 'setup' || state === 'login') return <EntryGate setup={state === 'setup'} done={() => void check()} />
  return <main className="loading"><Brand />{state === 'error' ? <><p role="alert">Studio could not connect.</p><button onClick={() => void check()}>Try again</button></> : <p role="status">Opening Studio…</p>}</main>
}
class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: Error) { console.error(error) }
  render() { return this.state.failed ? <main className="loading"><h1>Studio stopped unexpectedly</h1><button onClick={() => location.reload()}>Reload Studio</button></main> : this.props.children }
}
createRoot(document.getElementById('root')!).render(<Boundary>{location.pathname.startsWith('/apps/') ? <Suspense fallback={<p>Loading app…</p>}><ApplicationRuntime /></Suspense> : <App />}</Boundary>)
