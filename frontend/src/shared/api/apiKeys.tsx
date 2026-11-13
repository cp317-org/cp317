import { useEffect, useState } from 'react'

type UserApiKeyRecord = { id: string; created_at: string }

function isUserApiKeyRecord(value: unknown): value is UserApiKeyRecord {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as UserApiKeyRecord).id === 'string' &&
    typeof (value as UserApiKeyRecord).created_at === 'string'
  )
}

function csrfToken(): string {
  const m = document.cookie.match(/(^|;\s*)csrftoken=([^;]*)/)
  return m ? decodeURIComponent(m[2]) : ''
}

async function request<T>(
  path: string,
  validate: (value: unknown) => value is T,
  method: 'GET' | 'POST' | 'DELETE',
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const csrf = csrfToken()
  if (csrf) headers['X-CSRFToken'] = csrf

  const res = await fetch(path, {
    method,
    credentials: 'include',
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

  if (!res.ok) {
    const data = await res.json().catch(() => null)
    let msg = `Request failed (${res.status})`
    if (typeof data === 'object' && data !== null) {
      const obj = data as Record<string, unknown>
      if (Array.isArray(obj.api_key)) msg = obj.api_key.join(' ')
      else if (typeof obj.detail === 'string') msg = obj.detail
    }
    throw new Error(msg)
  }

  if (res.status === 204) return undefined as T

  const data: unknown = await res.json().catch(() => null)
  if (!validate(data)) throw new Error('Unexpected server response.')
  return data
}

export function createUserApiKey(apiKey: string) {
  return request('/api/keys/', isUserApiKeyRecord, 'POST', { api_key: apiKey })
}

export function listUserApiKeys() {
  const validate = (v: unknown): v is UserApiKeyRecord[] =>
    Array.isArray(v) && v.every(isUserApiKeyRecord)
  return request('/api/keys/', validate, 'GET')
}

export function deleteUserApiKey(id: string) {
  const validate = (_v: unknown): _v is undefined => true
  return request(`/api/keys/${encodeURIComponent(id)}/`, validate, 'DELETE')
}

export function ApiKeysForum() {
  const [value, setValue] = useState('')
  const [reveal, setReveal] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [keys, setKeys] = useState<UserApiKeyRecord[]>([])

  async function refresh() {
    try {
      setKeys(await listUserApiKeys())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load keys.')
    }
  }

  useEffect(() => {
    refresh()
  }, [])

  async function handleSubmit(event: { preventDefault(): void }) {
    event.preventDefault()
    if (pending) return
    const apiKey = value
    if (!apiKey) {
      setError('API key is required.')
      return
    }
    setPending(true)
    setError(null)
    setNotice(null)
    try {
      await createUserApiKey(apiKey)
      setValue('')
      setReveal(false)
      setNotice('Saved.')
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the key.')
    } finally {
      setPending(false)
    }
  }

  async function handleDelete(id: string) {
    setError(null)
    try {
      await deleteUserApiKey(id)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the key.')
    }
  }

  return (
    <section className="api-keys-forum">
      <h2>API keys</h2>

      <form onSubmit={handleSubmit} autoComplete="off" noValidate>
        <label htmlFor="api-key">API key</label>
        <input
          id="api-key"
          name="api_key"
          type={reveal ? 'text' : 'password'}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          disabled={pending}
          required
        />
        <button type="button" onClick={() => setReveal((r) => !r)} disabled={pending}>
          {reveal ? 'Hide' : 'Show'}
        </button>
        <button type="submit" disabled={pending || value.length === 0}>
          {pending ? 'Saving…' : 'Save key'}
        </button>
        {error && <p role="alert" className="error">{error}</p>}
        {notice && <p role="status" className="notice">{notice}</p>}
      </form>

      <h3>Saved keys</h3>
      <ul>
        {keys.map((k) => (
          <li key={k.id}>
            <code>{k.id}</code> — {k.created_at}
            <button type="button" onClick={() => handleDelete(k.id)}>Delete</button>
          </li>
        ))}
        {keys.length === 0 && <li>No keys saved yet.</li>}
      </ul>
    </section>
  )
}