import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowUpRight, Braces, History, PanelsTopLeft, Users } from 'lucide-react'
import { Puck, Render, type Data } from '@puckeditor/core'
import '@puckeditor/core/puck.css'
import { applicationSchema, type Application } from '../../../packages/sdk/src/application'
import type { RemotePackage } from '../../../packages/sdk/src/index'
import { appConfig, appScreenNodes, fromPuck, RuntimeContext, toPuck } from './app-config'
import { appRequest } from './app-request'
import { ActionsPanel, DataPanel, StatePanel } from './app-panels'
import { Button, Card, Input } from './app-ui'
import './application.css'

type AppEntry = { id: string; title: string; slug: string; live: string | null; version: number }
type AppDraft = AppEntry & { draft: string }
type Props = { activePlugins: string[]; remotePackages: RemotePackage[] }

function JsonPanel({ title, value, apply }: { title: string; value: unknown; apply: (value: unknown) => void }) {
  const [edited, setEdited] = useState<string>()
  const [error, setError] = useState('')
  return <Card><h3>{title}</h3>
    <textarea aria-label={title} value={edited ?? JSON.stringify(value, null, 2)} onChange={e => setEdited(e.target.value)} />
    <Button variant="outline" disabled={edited === undefined} onClick={() => {
      try { apply(JSON.parse(edited ?? '')); setEdited(undefined); setError('') }
      catch (error) { setError((error as Error).message) }
    }}>Apply {title.toLowerCase()}</Button>
    {error && <p role="alert">{error}</p>}
  </Card>
}

const editorViews = [
  { name: 'Design', icon: PanelsTopLeft },
  { name: 'Logic', icon: Braces },
  { name: 'Members', icon: Users },
  { name: 'Releases', icon: History }
] as const
const logicViews = ['Data', 'State', 'Actions', 'Advanced JSON'] as const

function AppEditor({ entry, activePlugins, remotePackages, close }: Props & { entry: AppDraft; close: () => void }) {
  const [document, setDocument] = useState(() => applicationSchema.parse(JSON.parse(entry.draft)))
  const [view, setView] = useState<(typeof editorViews)[number]['name']>('Design')
  const [logicView, setLogicView] = useState<(typeof logicViews)[number]>('Data')
  const [addingScreen, setAddingScreen] = useState(false)
  const [screenPath, setScreenPath] = useState('/')
  const [preview, setPreview] = useState(false)
  const [releases, setReleases] = useState<{ version: number }[]>([])
  const [invite, setInvite] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const version = useRef(entry.version)
  const saved = useRef(JSON.stringify(document))
  const locked = useRef(false)
  const conflict = useRef(false)
  const attempted = useRef<string | undefined>(undefined)
  const [published, setPublished] = useState(!!entry.live)
  const nodes = screenPath === '@shared' ? document.shared : document.screens.find(item => item.path === screenPath)?.nodes ?? []
  const [puckKey, setPuckKey] = useState(0)
  const config = useMemo(() => appConfig(activePlugins, remotePackages,
    [document.shared, ...document.screens.map(screen => screen.nodes)]), [screenPath, puckKey, activePlugins, remotePackages])
  const initial = useMemo(() => toPuck(nodes), [screenPath, puckKey])
  const serialized = JSON.stringify(document)
  const dirty = saved.current !== serialized

  const listReleases = useCallback(async () => {
    setReleases(await appRequest<{ version: number }[]>(`/admin/apps/${entry.id}/releases`))
  }, [entry.id])
  useEffect(() => { void listReleases().catch(error => setStatus(error.message)) }, [listReleases])

  const save = useCallback(async (publish: boolean, snapshot: Application) => {
    if (locked.current || conflict.current) return
    locked.current = true
    attempted.current = JSON.stringify(snapshot)
    setBusy(true)
    setStatus(publish ? 'Publishing…' : 'Saving draft…')
    try {
      const result = await appRequest<{ version: number }>(`/admin/apps/${entry.id}`, 'PUT',
        { version: version.current, document: snapshot, publish })
      version.current = result.version
      saved.current = JSON.stringify(snapshot)
      if (publish) { setPublished(true); void listReleases().catch(error => setStatus(error.message)) }
      setStatus(publish ? 'App published' : 'Draft saved')
    } catch (error) {
      const failure = error as Error & { status?: number }
      conflict.current = failure.status === 409
      setStatus(failure.message)
    } finally { locked.current = false; setBusy(false) }
  }, [entry.id, listReleases])
  useEffect(() => {
    if (!dirty || busy || conflict.current || attempted.current === serialized) return
    const timer = setTimeout(() => void save(false, document), 1500)
    return () => clearTimeout(timer)
  }, [document, dirty, busy, save, serialized])
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  function change(data: Data) {
    const result = fromPuck(data)
    setDocument(previous => screenPath === '@shared' ? { ...previous, shared: result }
      : { ...previous, screens: previous.screens.map(screen => screen.path === screenPath ? { ...screen, nodes: result } : screen) })
  }
  function appendScreen(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const path = '/' + String(data.get('path')).replace(/^\//, '')
    const next = { ...document, screens: [...document.screens, { path, title: String(data.get('title')), nodes: [] }] }
    const result = applicationSchema.safeParse(next)
    if (!result.success) { setStatus(result.error.issues[0].message); return }
    setDocument(result.data)
    setScreenPath(path)
    form.reset()
    setAddingScreen(false)
  }
  async function inviteMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    try {
      const result = await appRequest<{ url: string }>(`/admin/apps/${entry.id}/invites`, 'POST', Object.fromEntries(data))
      setInvite(new URL(result.url, location.origin).href)
    } catch (error) { setStatus((error as Error).message) }
  }
  async function restore(release: number) {
    if (locked.current || !confirm(`Make release ${release} live again?`)) return
    locked.current = true
    setBusy(true)
    try {
      const result = await appRequest<{ version: number }>(`/admin/apps/${entry.id}/restore`, 'POST', { version: version.current, release })
      version.current = result.version
      setPublished(true)
      setStatus(`Release ${release} is live`)
    } catch (error) { setStatus((error as Error).message) }
    finally { locked.current = false; setBusy(false) }
  }
  function apply(key: 'state' | 'collections' | 'queries' | 'actions', value: unknown) {
    const result = applicationSchema.safeParse({ ...document, [key]: value })
    if (!result.success) throw new Error(result.error.issues.map(issue => issue.message).join(' '))
    setDocument(result.data)
  }

  const previewConfig = useMemo(() => appConfig(activePlugins, remotePackages, [document.shared, nodes]), [preview, screenPath, activePlugins, remotePackages])
  return <section className="app-building app-editor">
    <header className="app-editor-command">
      <Button variant="outline" aria-label="Back to Apps" title="Back to Apps" onClick={() => {
        if (!dirty || confirm('Leave with unsaved changes?')) close()
      }}><ArrowLeft size={18} aria-hidden="true" /></Button>
      <div className="app-editor-title"><h1>{entry.title}</h1><p role="status">{status || (dirty ? 'Unsaved edits' : 'Draft ready')}</p></div>
      <Button disabled={busy || conflict.current} onClick={() => void save(true, document)}>Publish app</Button>
    </header>
    <nav className="app-editor-navigation" aria-label="App editor">
      {editorViews.map(({ name, icon: Icon }) => <button key={name} type="button" aria-pressed={view === name} onClick={() => {
        if (view === name) return
        setView(name)
        window.scrollTo(0, 0)
      }}><Icon size={17} aria-hidden="true" />{name}</button>)}
    </nav>
    {(dirty || conflict.current) && <div className="app-save-tools">
      {conflict.current ? <Button variant="outline" onClick={close}>Reload from Apps</Button>
        : <Button variant="outline" disabled={busy} onClick={() => void save(false, document)}>Save draft</Button>}
    </div>}
    <section aria-label="Design" hidden={view !== 'Design'}>
      <div className="app-design-tools">
        <label>Active screen<select value={screenPath} onChange={e => setScreenPath(e.target.value)}>
          {document.screens.map(screen => <option key={screen.path} value={screen.path}>{screen.title}</option>)}
          <option value="@shared">Shared layout</option>
        </select></label>
        <Button variant="outline" aria-expanded={addingScreen} aria-controls="app-add-screen"
          onClick={() => setAddingScreen(open => !open)}>New screen</Button>
        <Button variant="outline" onClick={() => { setPreview(!preview); setPuckKey(key => key + 1) }}>{preview ? 'Edit' : 'Preview'}</Button>
      </div>
      <form id="app-add-screen" className="app-add-screen" hidden={!addingScreen} onSubmit={appendScreen}>
        <label>New screen title<Input name="title" required maxLength={120} /></label>
        <label>Path<Input name="path" placeholder="/reports" required maxLength={160} /></label>
        <Button variant="outline">Add screen</Button>
      </form>
    <div className="app-builder-canvas">{preview ? <RuntimeContext.Provider value={{
      document, slug: entry.slug, readOnly: true, role: 'manager', recordId: '', members: [], user: { id: '', name: 'Preview' },
      state: Object.fromEntries(document.state.map(item => [item.key, item.initial])), set() {}, revision: 0,
      query: async () => ({ rows: [], more: false }), row: async () => ({ id: '', version: 1, values: {} }), action: async () => {}
    }}><div inert><Render config={previewConfig} data={toPuck(screenPath === '@shared' ? nodes : appScreenNodes(document.shared, nodes))} /></div></RuntimeContext.Provider>
      : <Puck height="clamp(330px, calc(100dvh - 185px), 900px)" key={`${screenPath}-${puckKey}`}
        config={config} data={initial} onChange={change} overrides={{ headerActions: () => <></> }} />}</div>
    </section>
    <section aria-label="Logic" hidden={view !== 'Logic'}>
      <nav className="app-logic-navigation" aria-label="Logic tools">
        {logicViews.map(name => <button key={name} type="button" aria-pressed={logicView === name} onClick={() => setLogicView(name)}>{name}</button>)}
      </nav>
      <div hidden={logicView !== 'Data'}><DataPanel document={document} apply={value => {
        const result = applicationSchema.safeParse(value)
        if (result.success) setDocument(result.data)
        else setStatus(result.error.issues[0].message)
      }} /></div>
      <div hidden={logicView !== 'State'}><StatePanel state={document.state} apply={state => apply('state', state)} /></div>
      <div hidden={logicView !== 'Actions'}><ActionsPanel document={document} apply={actions => apply('actions', actions)} /></div>
      <div hidden={logicView !== 'Advanced JSON'}><div className="app-editor-panels">
        <JsonPanel title="State" value={document.state} apply={value => apply('state', value)} />
        <JsonPanel title="Collections" value={document.collections} apply={value => apply('collections', value)} />
        <JsonPanel title="Queries" value={document.queries} apply={value => apply('queries', value)} />
        <JsonPanel title="Actions" value={document.actions} apply={value => apply('actions', value)} />
      </div></div>
    </section>
    <section aria-label="Members" hidden={view !== 'Members'}>
      <Card><h3>Membership</h3><form onSubmit={inviteMember}>
        <label>Invite email<Input name="email" type="email" required /></label>
        <label>Role<select name="role"><option value="member">Member</option><option value="manager">Manager</option></select></label>
        <Button>Create invite link</Button>
      </form>{invite && <label>Invitation link<Input readOnly value={invite} /></label>}</Card>
    </section>
    <section aria-label="Releases" hidden={view !== 'Releases'}>
      <Card><h3>Published versions</h3>
        {published && <Button asChild variant="outline"><a href={`/apps/${entry.slug}/`} target="_blank" rel="noreferrer">Open live app <ArrowUpRight size={16} /></a></Button>}{releases.length ? releases.map(release =>
        <Button key={release.version} variant="outline" disabled={busy} onClick={() => void restore(release.version)}>Restore version {release.version}</Button>
      ) : <p>No published versions yet.</p>}</Card>
    </section>
  </section>
}

export default function ApplicationWorkspace(props: Props) {
  const [apps, setApps] = useState<AppEntry[]>([])
  const [entry, setEntry] = useState<AppDraft>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  async function refresh() {
    try { setApps(await appRequest<AppEntry[]>('/admin/apps')) }
    catch (error) { setError((error as Error).message) }
    finally { setLoading(false) }
  }
  async function open(id: string) {
    try { setEntry(await appRequest<AppDraft>(`/admin/apps/${id}`)) }
    catch (error) { setError((error as Error).message) }
  }
  useEffect(() => { void refresh() }, [])
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setCreating(true)
    setError('')
    try {
      const { id } = await appRequest<{ id: string }>('/admin/apps', 'POST', Object.fromEntries(new FormData(event.currentTarget)))
      await open(id)
    } catch (error) { setError((error as Error).message) }
    finally { setCreating(false) }
  }
  if (entry) return <AppEditor {...props} entry={entry} close={() => { setEntry(undefined); void refresh() }} />
  return <section className="app-building app-library">
    <Card className="app-create"><h2>Create an app</h2><form onSubmit={create}>
      <label>App name<Input name="title" required maxLength={120} /></label>
      <label>App slug<Input name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={120} /></label>
      <label>Template<select name="template"><option value="task-manager">Task manager</option><option value="blank">Blank</option></select></label>
      <Button disabled={creating}>{creating ? 'Creating…' : 'Create app'}</Button>
    </form></Card>
    {error && <p role="alert">{error}</p>}
    <section className="app-library-list" aria-label="Your apps"><h2>Your apps</h2>
      {loading ? <p role="status">Loading apps…</p> : !apps.length && !error ? <Card><p>Create an app to get started.</p></Card> : null}
      <div className="app-library-grid">{apps.map(app => <Card key={app.id}>
        <div className="app-card-top"><span className="shortcut-icon"><PanelsTopLeft size={19} /></span>
          <span className={app.live ? 'app-status live' : 'app-status'}>{app.live ? 'Published' : 'Draft'}</span></div>
        <div><h3>{app.title}</h3><p className="app-path">/apps/{app.slug}/</p></div>
        <div className="app-card-actions"><Button variant="outline" onClick={() => void open(app.id)}>Edit app</Button>
          {app.live && <a href={`/apps/${app.slug}/`}>Open live app <ArrowUpRight size={15} /></a>}</div>
      </Card>)}</div>
    </section>
  </section>
}
