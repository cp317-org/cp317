import { useEffect, useRef, useState } from 'react'
import { ApiError, request } from './request'
import { getSession } from './study-client'
import { Button } from '../components/Button'

type UserApiKeyRecord = { id: string; created_at: string }

function keyRecord(value: unknown): UserApiKeyRecord {
  if (!value || typeof value !== 'object' || !('id' in value) || !('created_at' in value)
    || typeof value.id !== 'string' || !value.id || typeof value.created_at !== 'string'
    || !Number.isFinite(Date.parse(value.created_at))) throw new Error('Unexpected server response.')
  // Only metadata belongs in application state, even if a response adds fields.
  return { id: value.id, created_at: value.created_at }
}

export async function listUserApiKeys() {
  const data = await request('/keys/')
  if (!Array.isArray(data)) throw new Error('Unexpected server response.')
  return data.map(keyRecord)
}

export async function deleteUserApiKey(id: string): Promise<void> {
  if (await request(`/keys/${encodeURIComponent(id)}/`, 'DELETE') !== null) throw new Error('Unexpected server response.')
}

export function SavedKeysPage() {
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
          setExpired(true); setKeys([])
          setError('Your session has ended. Sign out and sign in again to manage your API keys.')
          return
        }
      } catch { /* Preserve the original failure when session status is uncertain. */ }
    }
    setError(reason instanceof Error ? reason.message : fallback)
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

  async function handleDelete(id: string) {
    if (disabled || inFlight.current || !window.confirm('Delete this saved Gemini key from Studyspace?')) return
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
      <div className="community-title"><div><h1>Saved Gemini keys</h1>
        <p className="text-muted">Chat and quizzes use your workspace’s Amazon Bedrock connection. You can remove keys saved before the switch.</p>
      </div></div>
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status" className="notice">{notice}</p>}
      {loadState === 'loading' && <p role="status">Loading saved keys…</p>}
      {loadState === 'error' && !expired && <Button className="button secondary" onClick={() => setRevision(current => current + 1)}>Retry loading keys</Button>}
      <ul>
        {keys.map(key => (
          <li key={key.id} className="post-response">
            <code>{key.id}</code> — <time dateTime={key.created_at}>{key.created_at}</time>{' '}
            <Button type="button" className="button secondary" disabled={disabled} onClick={() => void handleDelete(key.id)}>
              {pending === key.id ? 'Deleting…' : 'Delete'}
            </Button>
          </li>
        ))}
        {loadState === 'ready' && !expired && keys.length === 0 && <li>No saved keys.</li>}
      </ul>
    </section>
  )
}
