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

export function MarketplaceBlock({ src, title, block, values, editing }: {
  src: string; title: string; block: string; values: Record<string, string>; editing: boolean
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(180)
  const [ready, setReady] = useState(false)
  function update() {
    if (frame.current) sendRender(frame.current, block, values)
  }
  useEffect(update, [block, JSON.stringify(values)])
  useEffect(() => {
    const win = frame.current?.ownerDocument.defaultView
    function receive(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow || event.origin !== 'null' ||
        event.data?.type !== 'bragbox:resize' || !Number.isFinite(event.data.height)) return
      setHeight(Math.min(2000, Math.max(48, Math.ceil(event.data.height))))
      setReady(true)
    }
    win?.addEventListener('message', receive)
    return () => win?.removeEventListener('message', receive)
  }, [])
  return <div>
    {!ready && <p role="status">{title}</p>}
    <iframe ref={frame} src={new URL(src, window.location.origin).href} title={title} sandbox="allow-scripts" referrerPolicy="no-referrer"
      onLoad={update} tabIndex={editing ? -1 : undefined}
      style={{ display: 'block', width: '100%', height, border: 0, pointerEvents: editing ? 'none' : undefined }} />
  </div>
}
