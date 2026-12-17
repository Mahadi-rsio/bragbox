import { useBlueprint } from './blueprint-runtime'
import type { BlockRelease, BlueprintIntegration } from '../../../packages/sdk/src/marketplace'
import type { SimpleAuthSettings } from '../../../packages/sdk/src/simple-auth'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Render } from '@puckeditor/core'
import type { Application, RecordRow, Scalar } from '../../../packages/sdk/src/application'
import { appConfig, appScreenNodes, RuntimeContext, toPuck, type Runtime } from './app-config'
import { appRequest } from './app-request'
import { Button, Card, Input } from './app-ui'
import './application.css'

type PublishedApp = {
  title: string; document: Application; user: Runtime['user']; role: Runtime['role']; members: Runtime['members']
  marketplaceBlocks?: BlockRelease[]
  blueprintIntegrations?: BlueprintIntegration[]
}

function SignIn({ slug, refresh, settings }: { slug: string; refresh: () => void; settings?: SimpleAuthSettings }) {
  const token = new URLSearchParams(location.search).get('invite')
  const [error, setError] = useState('')
  const [needsAccount, setNeedsAccount] = useState(false)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  async function inspectInvite() {
    if (!token) return
    try {
      const result = await appRequest<{ email: string; accepted?: boolean; needsAccount?: boolean }>(`/apps/${slug}/invite`, 'POST', { token })
      setEmail(result.email)
      setNeedsAccount(!!result.needsAccount)
      if (result.accepted) finish()
    } catch (error) {
      const failure = error as Error & { status?: number; data?: { email?: string } }
      setEmail(failure.data?.email ?? '')
      setError(failure.message)
    }
  }
  function finish() {
    const url = new URL(location.href)
    url.searchParams.delete('invite')
    url.searchParams.delete('signin')
    history.replaceState(null, '', url)
    refresh()
  }
  useEffect(() => { void inspectInvite() }, [token, slug])
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    const data = new FormData(event.currentTarget)
    try {
      const password = String(data.get('password'))
      if (token && needsAccount) await appRequest(`/apps/${slug}/invite`, 'POST', { token, name: data.get('name'), password })
      await appRequest(`/apps/${slug}/auth/sign-in/email`, 'POST', { email, password })
      if (token && !needsAccount) await appRequest(`/apps/${slug}/invite`, 'POST', { token })
      finish()
    } catch (error) { setError((error as Error).message) }
    finally { setBusy(false) }
  }
  return <Card className={`mx-auto mt-12 max-w-md${settings ? ' simple-auth' : ''}`}>
    <h1>{needsAccount ? 'Accept your invitation' : settings?.title || 'Sign in to the app'}</h1>
    {settings?.description && !needsAccount && <p>{settings.description}</p>}
    <form onSubmit={submit} className="grid gap-3">
      {needsAccount && <label>Name<Input name="name" autoComplete="name" required /></label>}
      <label>Email<Input type="email" required value={email} onChange={e => setEmail(e.target.value)} readOnly={needsAccount} autoComplete="email" /></label>
      <label>Password<Input name="password" type="password" autoComplete={needsAccount ? 'new-password' : 'current-password'} required minLength={needsAccount ? 12 : undefined} /></label>
      <Button disabled={busy}>{busy ? 'Please wait…' : needsAccount ? 'Create account' : settings?.button || 'Sign in'}</Button>
    </form>
    {error && <p role="alert">{error}</p>}
  </Card>
}

function Published({ slug, screenPath, data }: { slug: string; screenPath: string; data: PublishedApp }) {
  const search = new URLSearchParams(location.search)
  const { document, user, members, role } = data
  const screen = document.screens.find(item => item.path === screenPath)
  const [state, setState] = useState<Record<string, Scalar>>(() => Object.fromEntries(document.state.map(variable => {
    const initial = variable.initial
    const stored = variable.scope === 'url' ? search.get(variable.key)
      : variable.scope === 'session' ? sessionStorage.getItem(`bragbox:${user?.id ?? 'guest'}:${slug}:${variable.key}`) : null
    const value = stored === null ? initial : variable.scope === 'session' ? JSON.parse(stored) as Scalar
      : typeof initial === 'number' ? (Number.isFinite(Number(stored)) ? Number(stored) : initial)
      : typeof initial === 'boolean' ? stored === 'true' : stored
    return [variable.key, value]
  })))
  const [revision, refresh] = useState(0)
  const [notice, setNotice] = useState<{ error: boolean; text: string }>()
  const [pending, setPending] = useState(false)
  const locked = useRef(false)
  function set(key: string, value: Scalar) {
    setState(previous => ({ ...previous, [key]: value }))
    const variable = document.state.find(item => item.key === key)
    if (variable?.scope === 'session') sessionStorage.setItem(`bragbox:${user?.id ?? 'guest'}:${slug}:${key}`, JSON.stringify(value))
    if (variable?.scope === 'url') {
      const url = new URL(location.href)
      if (value === null || value === '') url.searchParams.delete(key)
      else url.searchParams.set(key, String(value))
      history.replaceState(null, '', url)
    }
  }
  const query = useCallback<Runtime['query']>((id, filter, page) =>
    appRequest(`/apps/${slug}/query/${encodeURIComponent(id)}?${new URLSearchParams({ filter, page: String(page) })}`), [slug])
  const row = useCallback((collection: string, id: string) =>
    appRequest<RecordRow>(`/apps/${slug}/records/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`), [slug])
  async function action(id: string, input: { id?: string; version?: number; values?: Record<string, Scalar> } = {}, valid = true) {
    if (!id || locked.current) return
    locked.current = true
    setPending(true)
    setNotice(undefined)
    async function execute(name: string, depth: number): Promise<void> {
      if (depth > 5 || !Object.hasOwn(document.actions, name)) throw new Error('Action unavailable or branches are circular.')
      const flow = document.actions[name]
      try {
        for (const [index, step] of flow.steps.entries()) {
          switch (step.kind) {
            case 'setState': set(step.key, step.value); break
            case 'openDialog': set(step.key, true); break
            case 'closeDialog': set(step.key, false); break
            case 'navigate': location.assign(`/apps/${slug}${step.path}`); return
            case 'validateForm': if (!valid) throw new Error('Correct the form fields before saving.'); break
            case 'showToast': setNotice({ text: step.message, error: false }); break
            case 'runQuery': refresh(value => value + 1); break
            default:
              const result = await appRequest<Record<string, Scalar>>(`/apps/${slug}/actions/${encodeURIComponent(name)}/${index}`, 'POST',
                step.kind === 'marketplace' ? ('values' in input ? input.values ?? {} : state) : input)
              setState(previous => ({
                ...previous,
                ...Object.fromEntries(Object.entries(result).map(([key, value]) => [`result.${name}.${key}`, value]))
              }))
              refresh(value => value + 1)
          }
        }
      } catch (error) {
        if (flow.onError) return execute(flow.onError, depth + 1)
        throw error
      }
      if (flow.onSuccess) return execute(flow.onSuccess, depth + 1)
    }
    try { await execute(id, 0) }
    catch (error) { setNotice({ text: (error as Error).message, error: true }) }
    finally { locked.current = false; setPending(false) }
  }
  const config = useMemo(() => appConfig([document.shared, ...document.screens.map(item => item.nodes)], data.marketplaceBlocks), [data])
  const blueprint = useBlueprint(screen, document, data.marketplaceBlocks, data.blueprintIntegrations, state, set, slug)
  if (!screen) return <Card><h1>Screen unavailable</h1><a href={`/apps/${slug}/`}>Go to the app home</a></Card>
  return <RuntimeContext.Provider value={{ document, slug, state, set, query, row, action, revision, user, role, members,
    readOnly: false, blueprint, recordId: search.get('id') ?? '' }}>
    {role === 'guest' && (document.collections.length > 0 || screen.blueprint?.nodes.some(node => node.kind === 'integration')) &&
      <a href="?signin=1">Sign in to this app</a>}
    {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
    {pending && <p role="status">Working…</p>}
    <main className="app-screen"><Render config={config} data={toPuck(appScreenNodes(document.shared, screen.nodes))} /></main>
  </RuntimeContext.Provider>
}

export default function ApplicationRuntime() {
  const [, , slug, ...parts] = location.pathname.split('/')
  const screenPath = '/' + parts.filter(Boolean).join('/')
  const [data, setData] = useState<PublishedApp>()
  const [error, setError] = useState<{ status?: number; message: string; data?: { signIn?: SimpleAuthSettings } }>()
  async function refresh() {
    try {
      const params = new URLSearchParams(location.search)
      const signIn = params.has('invite') || params.has('signin')
      setData(await appRequest<PublishedApp>(`/apps/${encodeURIComponent(slug)}${signIn ? '?signin=1' : ''}`))
      setError(undefined)
    }
    catch (error) { setError(error as Error & { status?: number; data?: { signIn?: SimpleAuthSettings } }) }
  }
  useEffect(() => { void refresh() }, [slug])
  const canSignIn = error?.status === 401 || (error?.status === 403 && new URLSearchParams(location.search).has('invite'))
  return <div className="app-surface">{data ? <Published slug={slug} screenPath={screenPath} data={data} /> : canSignIn
    ? <SignIn slug={slug} refresh={() => void refresh()} settings={error?.data?.signIn} />
    : error ? <Card><h1>App unavailable</h1><p role="alert">{error.message}</p><Button variant="outline" onClick={() => void appRequest(`/apps/${encodeURIComponent(slug)}/auth/sign-out`, 'POST', {}).then(() => location.reload())}>Switch app account</Button></Card>
      : <p role="status">Loading app…</p>}</div>
}
