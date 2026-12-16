import { lazy, Suspense } from 'react'
import { Component, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowUpRight, Blocks, Check, Database, FileText, LayoutDashboard, LogOut, Plug, Settings } from 'lucide-react'
import { type RemotePackage } from '../../../packages/sdk/src/index'
import type { Content } from '../../../packages/database/src/index'
import './studio.css'

type Site = { name: string; description: string; theme: string }
type Entry = Pick<Content, 'id' | 'title' | 'kind' | 'slug' | 'updated' | 'liveSlug'>
type Dashboard = { entries: Entry[]; site: Site; activePlugins: string[]; remotePackages: RemotePackage[] }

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
    <h1>A space to<br />build your site.</h1><p>Design and publish in the visual App Builder.</p></div>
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

const ApplicationWorkspace = lazy(() => import('./app-workspace'))
const ApplicationRuntime = lazy(() => import('./application-runtime'))

function Studio({ data, refresh, logout }: { data: Dashboard; refresh: () => Promise<void>; logout: () => Promise<void> }) {
  const [tab, setTab] = useState('Dashboard')
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [dark, setDark] = useState(() => localStorage.getItem('nova-dark') === '1')
  useEffect(() => { document.documentElement.dataset.mode = dark ? 'dark' : 'light'; localStorage.setItem('nova-dark', dark ? '1' : '0') }, [dark])
  const { entries, site } = data
  const pages = entries.filter(item => item.kind === 'page' && item.liveSlug)
  const posts = entries.filter(item => item.kind === 'post' && item.liveSlug)
  const drafts = entries.filter(item => !item.liveSlug)
  const shown = entries.filter(item => `${item.title} ${item.slug}`.toLowerCase().includes(search.toLowerCase()))
  async function run(action: () => Promise<void>) {
    setError('')
    setBusy(true)
    try { await action() } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  const nav = [{ label: 'Dashboard', icon: LayoutDashboard }, { label: 'Apps', icon: LayoutDashboard }, { label: 'Plugin Store', icon: Plug }, { label: 'Database', icon: Database }, { label: 'Settings', icon: Settings }]
  return <div className="shell"><aside className="sidebar"><Brand /><div className="site-switch"><span>{site.name[0]?.toUpperCase()}</span><div>{site.name}<small>Website workspace</small></div></div>
    <nav>{nav.map(({ label, icon: Icon }) => <button aria-current={tab === label ? 'page' : undefined} key={label} onClick={() => { setTab(label); setSearch(''); setError('') }}><Icon size={17} />{label}</button>)}</nav>
    <div className="sidebar-footer"><button onClick={() => setDark(!dark)}>{dark ? 'Light mode' : 'Dark mode'}</button><button disabled={busy} onClick={() => void run(logout)}><LogOut size={16} /> Sign out</button></div></aside>
    <main className="workspace"><header className="workspace-top"><span>Workspace <span className="muted">/</span> {tab}</span><a href="/" target="_blank" rel="noreferrer">Visit site <ArrowUpRight size={16} /></a></header>
    <div className="workspace-inner"><div className="page-heading"><div><h1>{tab === 'Dashboard' ? 'Overview' : tab}</h1><p>{tab === 'Dashboard' ? 'See what’s published and pick up where you left off.' : tab === 'Settings' ? 'Manage your website identity and appearance.' : tab === 'Plugin Store' ? 'Install and manage bundled extensions.' : tab === 'Database' ? 'Manage the PostgreSQL connection used by plugins.' : `Manage and publish your ${tab.toLowerCase()}.`}</p></div>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {tab === 'Apps' ? <Suspense fallback={<p>Loading Apps…</p>}><ApplicationWorkspace activePlugins={data.activePlugins} remotePackages={data.remotePackages} /></Suspense> : tab === 'Plugin Store' ? <PluginStore refresh={refresh} /> : tab === 'Database' ? <DatabaseConnector /> : tab === 'Settings' ? <form className="card settings" onSubmit={e => {
      e.preventDefault(); const input = Object.fromEntries(new FormData(e.currentTarget))
      void run(async () => { await api('admin/site', 'PUT', input); await refresh() })
    }}><label>Website name<input name="name" required defaultValue={site.name} /></label><label>Description<textarea name="description" defaultValue={site.description} /></label>
    <label>Theme<select name="theme" defaultValue={site.theme}><option value="default">Default · Business</option><option value="minimal">Minimal · Editorial</option></select></label><button className="primary" disabled={busy}><Check size={16} /> Save settings</button></form> : <>
    {tab === 'Dashboard' && <div className="metrics">{[['Published pages', pages.length], ['Published posts', posts.length], ['Unpublished entries', drafts.length]].map(([label, value]) =>
      <article className="card metric" key={label}><FileText size={19} /><p>{label}</p><strong>{value}</strong></article>)}</div>}
    <section className="card content-list"><div className="list-header"><h2>Existing pages and posts</h2>
      <input aria-label="Search content" placeholder="Search content…" value={search} onChange={e => setSearch(e.target.value)} /></div>
      {shown.length ? <ul>{shown.map(item => <li key={item.id}><div className="entry-row">
        <span className="entry-icon"><FileText size={17} /></span><span className="entry-title"><strong>{item.title}</strong><small>{item.kind} · {new Date(item.updated).toLocaleDateString()}</small></span>
        <span className={`badge ${item.liveSlug ? 'live' : ''}`}>{item.liveSlug ? 'Published' : 'Draft'}</span></div></li>)}</ul> :
        <div className="empty"><FileText size={27} /><p>{search ? 'No content matches your search.' : 'No existing pages or posts. Open Apps to build something new.'}</p></div>}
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
