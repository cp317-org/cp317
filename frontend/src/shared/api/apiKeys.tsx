import { useEffect, useRef, useState } from 'react'
import { ApiError, request } from './request'
import { getSession } from './study-client'
import { Button } from '../components/Button'

type UserApiKeyRecord = { id: string; created_at: string }
const keyHint = 'Use 1–512 printable ASCII characters, without spaces.'

function keyRecord(value: unknown): UserApiKeyRecord {
  if (!value || typeof value !== 'object' || !('id' in value) || !('created_at' in value)
    || typeof value.id !== 'string' || !value.id || typeof value.created_at !== 'string'
    || !Number.isFinite(Date.parse(value.created_at))) throw new Error('Unexpected server response.')
  // Only metadata belongs in application state, even if a response adds fields.
  return { id: value.id, created_at: value.created_at }
}

export async function createUserApiKey(apiKey: string) {
  return keyRecord(await request('/keys/', 'POST', { api_key: apiKey }))
}

export async function listUserApiKeys() {
  const data = await request('/keys/')
  if (!Array.isArray(data)) throw new Error('Unexpected server response.')
  return data.map(keyRecord)
}

export async function deleteUserApiKey(id: string): Promise<void> {
  if (await request(`/keys/${encodeURIComponent(id)}/`, 'DELETE') !== null) throw new Error('Unexpected server response.')
}

export function ApiKeysForum() {
  const [value, setValue] = useState('')
  const [reveal, setReveal] = useState(false)
  const [pending, setPending] = useState<string | null>(null)
  const inFlight = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [keys, setKeys] = useState<UserApiKeyRecord[]>([])
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [revision, setRevision] = useState(0)
  const [expired, setExpired] = useState(false)

  async function showError(reason: unknown, fallback: string) {
    if (reason instanceof ApiError && [401, 403].includes(reason.status)) {
      try {
        if (await getSession() === null) {
          setExpired(true); setValue(''); setReveal(false); setKeys([])
          setError('Your session has ended. Sign out and sign in again to manage your API keys.')
          return
        }
      } catch { /* Preserve the original failure when session status is uncertain. */ }
    }
    const message = reason instanceof Error ? reason.message : fallback
    setError(value && message.includes(value) ? fallback : message)
  }

  useEffect(() => {
    let current = true
    setLoadState('loading'); setError(null)
    void listUserApiKeys().then(records => {
      if (current) { setKeys(records); setLoadState('ready') }
    }).catch(async reason => {
      if (current) {
        await showError(reason, 'Could not load keys.')
        if (current) setLoadState('error')
      }
    })
    return () => { current = false }
  }, [revision])

  const disabled = pending !== null || loadState !== 'ready' || expired

  async function handleSubmit(event: { preventDefault(): void }) {
    event.preventDefault()
    if (disabled || inFlight.current) return
    if (!/^[!-~]{1,512}$/.test(value)) { setError(keyHint); return }
    inFlight.current = true
    setPending('save'); setError(null); setNotice(null)
    try {
      const saved = await createUserApiKey(value)
      setKeys(current => [saved, ...current.filter(key => key.id !== saved.id)])
      setValue(''); setReveal(false); setNotice('Saved.')
    } catch (reason) {
      await showError(reason, 'Could not save the key.')
    } finally {
      inFlight.current = false; setPending(null)
    }
  }

  async function handleDelete(id: string) {
    if (disabled || inFlight.current || !window.confirm('Delete this saved API key? AI will use the newest remaining key, or the platform key when available.')) return
    inFlight.current = true
    setPending(id); setError(null); setNotice(null)
    try {
      await deleteUserApiKey(id)
      setKeys(current => current.filter(key => key.id !== id))
      setNotice('Deleted.')
    } catch (reason) {
      await showError(reason, 'Could not delete the key.')
    } finally {
      inFlight.current = false; setPending(null)
    }
  }

  return (
    <section className="api-keys-forum">
      <div className="community-title"><div><h1>API keys</h1>
        <p className="text-muted">Your newest saved key is used for AI. Saved keys are never shown again.</p>
        <p className="text-muted">If no personal key is saved, AI uses the platform key when available.</p>
      </div></div>
      <form className="community-form comment-reply-form" onSubmit={event => void handleSubmit(event)} autoComplete="off">
        <label htmlFor="api-key">API key
          <input id="api-key" name="api_key" type={reveal ? 'text' : 'password'} value={value}
            onChange={event => setValue(event.target.value)} autoComplete="off" autoCorrect="off"
            autoCapitalize="off" spellCheck={false} disabled={disabled} maxLength={512} pattern="[!-~]+" aria-describedby="api-key-help" required />
        </label>
        <p id="api-key-help" className="text-muted">{keyHint}</p>
        <div className="comment-reply-actions">
          <Button type="button" className="button secondary" onClick={() => setReveal(current => !current)} disabled={disabled} aria-pressed={reveal}>
            {reveal ? 'Hide' : 'Show'}
          </Button>
          <Button type="submit" className="button primary" disabled={disabled || !value.trim()}>
            {pending === 'save' ? 'Saving…' : 'Save key'}
          </Button>
        </div>
      </form>
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status" className="notice">{notice}</p>}
      {loadState === 'loading' && <p role="status">Loading saved keys…</p>}
      {loadState === 'error' && !expired && <Button className="button secondary" onClick={() => setRevision(current => current + 1)}>Retry loading keys</Button>}
      <h2>Saved keys</h2>
      <ul>
        {keys.map(key => (
          <li key={key.id} className="post-response">
            <code>{key.id}</code> — <time dateTime={key.created_at}>{key.created_at}</time>{' '}
            <Button type="button" className="button secondary" disabled={disabled} onClick={() => void handleDelete(key.id)}>
              {pending === key.id ? 'Deleting…' : 'Delete'}
            </Button>
          </li>
        ))}
        {loadState === 'ready' && !expired && keys.length === 0 && <li>No keys saved yet.</li>}
      </ul>
    </section>
  )
}
