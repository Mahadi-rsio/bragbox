import { useEffect, useLayoutEffect, useRef, useState } from 'react'

export function MediaPicker({ select }: { select: (url: string) => void }) {
  // An upload may finish after other edits or after this block was closed.
  const onUploaded = useRef<typeof select | null>(null)
  useLayoutEffect(() => {
    onUploaded.current = select
    return () => { onUploaded.current = null }
  }, [select])
  const [files, setFiles] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  useEffect(() => {
    fetch('/api/admin/media').then(response => {
      if (!response.ok) throw new Error()
      return response.json()
    }).then(setFiles).catch(() => setError('Could not load media.')).finally(() => setBusy(false))
  }, [])
  async function upload(file: File) {
    if (file.size > 8 * 1024 * 1024) return setError('Choose an image under 8 MB.')
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/admin/media?name=' + encodeURIComponent(file.name), {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Upload failed.')
      setFiles([result, ...files])
      setQuery('')
      onUploaded.current?.('/media/' + result)
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  return <details className="media-picker"><summary>Media library</summary>
    <p>Uploads are public. JPEG, PNG or WebP up to 8 MB.</p>
    <input aria-label="Upload image" disabled={busy} type="file" accept="image/jpeg,image/png,image/webp" onChange={e => {
      const file = e.target.files?.[0]
      if (file) void upload(file)
      e.target.value = ''
    }} />
    {error && <p role="alert">{error}</p>}
    <input type="search" aria-label="Search images" placeholder="Search images" value={query} onChange={e => setQuery(e.target.value)} />
    <div>{files.filter(file => file.slice(37).includes(query.toLowerCase())).map(file =>
      <button key={file} onClick={() => select('/media/' + file)}>
        <img loading="lazy" src={'/media/' + file} alt="" />{file.slice(37)}
      </button>)}</div>
  </details>
}
