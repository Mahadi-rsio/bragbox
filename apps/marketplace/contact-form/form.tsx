import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import './form.css'

function ContactForm({ title, description }: { title: string; description: string }) {
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState<HTMLFormElement | null>(null)
  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setStatus('Sending…')
    const receiver = (message: MessageEvent) => {
      if (message.source !== window.parent || message.data?.type !== 'bragbox:submission-result') return
      window.removeEventListener('message', receiver)
      clearTimeout(timeout)
      setBusy(false)
      if (message.data.ok) form?.reset()
      setStatus(message.data.ok ? 'Message sent.' : message.data.error || 'Could not send the message.')
    }
    const timeout = setTimeout(() => {
      window.removeEventListener('message', receiver)
      setBusy(false)
      setStatus('Could not send the message. Try again.')
    }, 15_000)
    window.addEventListener('message', receiver)
    parent.postMessage({ type: 'bragbox:submit', values: Object.fromEntries(new FormData(event.currentTarget)) }, '*')
  }
  return <form ref={setForm} onSubmit={submit}>
    <h2>{title}</h2>
    {description && <p>{description}</p>}
    <label>Name<input name="name" autoComplete="name" maxLength={120} required /></label>
    <label>Email<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
    <label>Message<textarea name="message" rows={5} maxLength={4000} required /></label>
    <button disabled={busy}>Send message</button>
    {status && <p role="status">{status}</p>}
  </form>
}

const mount = document.getElementById('block')!
const root = createRoot(mount)
window.addEventListener('message', event => {
  if (event.source !== parent || event.data?.type !== 'bragbox:render' || event.data.block !== 'contact') return
  root.render(<ContactForm title={event.data.values.title} description={event.data.values.description} />)
})
new ResizeObserver(() => parent.postMessage({ type: 'bragbox:resize', height: mount.getBoundingClientRect().height }, '*')).observe(mount)
