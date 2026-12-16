import { appRequest } from './app-request'
import { useEffect, useRef, useState } from 'react'

const canvases = new WeakSet<Document>()
const renderEvent = 'bragbox:render-in-canvas'

function sendRender(frame: HTMLIFrameElement, block: string, values: Record<string, string>) {
  const message = { type: 'bragbox:render', block, values }
  const canvas = frame.ownerDocument
  if (canvas === document) {
    frame.contentWindow?.postMessage(message, '*')
    return
  }
  // Puck portals React into the canvas. Send from the canvas realm so the block sees its parent as the sender.
  if (!canvases.has(canvas)) {
    const relay = canvas.createElement('script')
    relay.textContent = `document.addEventListener('${renderEvent}', event => {
      if (event.target instanceof HTMLIFrameElement) event.target.contentWindow?.postMessage(event.detail, '*')
    })`
    canvas.head.append(relay)
    relay.remove()
    canvases.add(canvas)
  }
  frame.dispatchEvent(new CustomEvent(renderEvent, { detail: message, bubbles: true }))
}

export function MarketplaceBlock({ src, title, block, values, editing, form }: {
  src: string; title: string; block: string; values: Record<string, string>; editing: boolean; form?: string
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(180)
  const [ready, setReady] = useState(false)
  const token = useRef<string | undefined>(undefined)
  const submitting = useRef(false)
  function update() {
    if (frame.current) sendRender(frame.current, block, values)
  }
  useEffect(update, [block, JSON.stringify(values)])
  useEffect(() => {
    const win = frame.current?.ownerDocument.defaultView
    function receive(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow || event.origin !== 'null') return
      if (event.data?.type === 'bragbox:resize' && Number.isFinite(event.data.height)) {
        setHeight(Math.min(2000, Math.max(48, Math.ceil(event.data.height))))
        setReady(true)
      } else if (event.data?.type === 'bragbox:submit' && form && !editing && !submitting.current) {
        submitting.current = true
        const sender = frame.current?.contentWindow
        void (async () => {
          try {
            token.current ??= (await appRequest<{ token: string }>(form)).token
            await appRequest(form, 'POST', { token: token.current, values: event.data.values })
            token.current = undefined
            sender?.postMessage({ type: 'bragbox:submission-result', ok: true }, '*')
          } catch (error) {
            if ((error as { status?: number }).status === 403) token.current = undefined
            sender?.postMessage({ type: 'bragbox:submission-result', ok: false, error: (error as Error).message }, '*')
          } finally { submitting.current = false }
        })()
      }
    }
    win?.addEventListener('message', receive)
    return () => win?.removeEventListener('message', receive)
  }, [editing, form])
  return <div>
    {!ready && <p role="status">{title}</p>}
    <iframe ref={frame} src={new URL(src, window.location.origin).href} title={title} sandbox={form ? "allow-scripts allow-forms" : "allow-scripts"} referrerPolicy="no-referrer"
      onLoad={update} tabIndex={editing ? -1 : undefined}
      style={{ display: 'block', width: '100%', height, border: 0, pointerEvents: editing ? 'none' : undefined }} />
  </div>
}
