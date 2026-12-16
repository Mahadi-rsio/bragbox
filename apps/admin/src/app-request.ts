export async function appRequest<T>(path: string, method = 'GET', value?: unknown): Promise<T> {
  const response = await fetch('/api' + path, {
    method, headers: value === undefined ? {} : { 'Content-Type': 'application/json' },
    body: value === undefined ? undefined : JSON.stringify(value)
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(data.error ?? 'Request failed.'), { status: response.status, data })
  return data
}
